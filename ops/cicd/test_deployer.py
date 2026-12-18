"""Executor safety regressions; run: python3 -m unittest discover -s ops/cicd -p test_deployer.py -v."""
import importlib.util
import io
import json
import hashlib
import os
from pathlib import Path
import subprocess
import sys
from typing import Any
import tarfile
import tempfile
import unittest
from unittest.mock import patch

MODULE = Path(__file__).with_name('deployer.py')
spec = importlib.util.spec_from_file_location('scmu_deployer', MODULE)
assert spec is not None and spec.loader is not None
d: Any = importlib.util.module_from_spec(spec)
spec.loader.exec_module(d)


class SafetyTests(unittest.TestCase):
    def test_source_path_policy(self):
        self.assertIsNotNone(d, 'executor implementation is missing')
        for name in ['backend/prisma/schema.prisma', 'ops/cicd/deployer.py', '.env.example', 'backend/.env.example']:
            self.assertEqual(d.source_path(name), name)
        for name in ['../x', '/etc/passwd', 'a/../../x', 'a//b', './x', 'deploy/compose.yml', 'deploy/private/x', '.git/config', 'backend/.env', 'backend/.env.production', 'backend/uploads/a', 'a\\b', 'x\x00y']:
            with self.subTest(name=name), self.assertRaises(d.DeployError):
                d.source_path(name)


def make_artifact(root, files=None):
    files = dict(files or {'backend/prisma/schema.prisma': b'schema', 'frontend/nginx.conf': b'upstream', 'README.md': b'new'})
    files.setdefault('backend/package.json', b'{"scripts":{"start":"node server.js","migrate":"prisma migrate deploy","seed":"node prisma/seed.js"}}')
    files.setdefault('ops/cicd/Dockerfile.backend', Path(__file__).with_name('Dockerfile.backend').read_bytes())
    root.mkdir(parents=True, exist_ok=True)
    with tarfile.open(root / 'source.tar.gz', 'w:gz') as tar:
        for name, content in files.items():
            info = tarfile.TarInfo(name)
            info.size = len(content)
            info.mode = 0o644
            tar.addfile(info, io.BytesIO(content))
    with tarfile.open(root / 'images.tar.gz', 'w:gz') as tar:
        image_manifest = json.dumps([{'Config': 'config.json', 'RepoTags': ['scmu-ci-' + s + ':' + 'a' * 40], 'Layers': []} for s in ('backend', 'frontend')]).encode()
        info = tarfile.TarInfo('manifest.json')
        info.size = len(image_manifest)
        tar.addfile(info, io.BytesIO(image_manifest))
    commit = 'a' * 40
    release = {'schema': 1, 'repository': 'nkofjar/scmu-manage', 'commit': commit,
               'images': {s: {'tag': 'scmu-ci-' + s + ':' + commit, 'id': 'sha256:' + h * 64}
                          for s, h in [('backend', 'b'), ('frontend', 'c')]},
               'source_sha256': hashlib.sha256((root / 'source.tar.gz').read_bytes()).hexdigest(),
               'images_sha256': hashlib.sha256((root / 'images.tar.gz').read_bytes()).hexdigest()}
    (root / 'release.json').write_text(json.dumps(release))
    return release


class ArtifactTests(unittest.TestCase):
    def test_release_hash_identity_and_source_archive_validation(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            release = make_artifact(root)
            self.assertTrue(hasattr(d, 'validate_artifact'), 'artifact validation missing')
            checked = d.validate_artifact(root)
            self.assertEqual(checked['release'], release)
            self.assertEqual(set(checked['source']), {'backend/prisma/schema.prisma', 'frontend/nginx.conf', 'README.md', 'backend/package.json', 'ops/cicd/Dockerfile.backend'})
            (root / 'images.tar.gz').write_bytes(b'corrupt')
            with self.assertRaises(d.DeployError):
                d.validate_artifact(root)
            make_artifact(root)
            for key, value in [('commit', 'abc'), ('repository', 'evil/repo'), ('schema', True)]:
                bad = dict(release, **{key: value})
                (root / 'release.json').write_text(json.dumps(bad))
                with self.subTest(key=key), self.assertRaises(d.DeployError):
                    d.validate_artifact(root)
            release['images']['backend']['tag'] = 'other:latest'
            (root / 'release.json').write_text(json.dumps(release))
            with self.assertRaises(d.DeployError):
                d.validate_artifact(root)

    def test_source_tar_rejects_special_members_and_duplicate_paths(self):
        self.assertTrue(hasattr(d, 'source_inventory'), 'source inventory missing')
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'source.tar.gz'
            for kind in [tarfile.SYMTYPE, tarfile.LNKTYPE, tarfile.CHRTYPE, tarfile.FIFOTYPE]:
                with tarfile.open(path, 'w:gz') as tar:
                    entry = tarfile.TarInfo('backend/a')
                    entry.type, entry.linkname = kind, '/etc/passwd'
                    tar.addfile(entry)
                with self.subTest(kind=kind), self.assertRaises(d.DeployError):
                    d.source_inventory(path)
            with tarfile.open(path, 'w:gz') as tar:
                for _ in range(2):
                    entry = tarfile.TarInfo('same')
                    tar.addfile(entry, io.BytesIO(b''))
            with self.assertRaises(d.DeployError):
                d.source_inventory(path)


class PlanTests(unittest.TestCase):
    def fixture(self, root):
        production, artifact = root / 'production', root / 'artifact'
        production.mkdir()
        make_artifact(artifact)
        files = {'backend/prisma/schema.prisma': b'schema', 'frontend/nginx.conf': b'old nginx', 'old.txt': b'old'}
        for name, data in files.items():
            path = production / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        deploy = production / 'deploy'
        (deploy / 'private').mkdir(parents=True)
        (deploy / 'private/production.env').write_text('NOT_A_REAL_SECRET=fixture\n')
        (deploy / 'nginx.conf').write_bytes(b'local proxy override')
        manifest = {'repository': d.REPOSITORY, 'commit': 'e' * 40,
                    'sha256': {n: hashlib.sha256(v).hexdigest() for n, v in files.items()},
                    'overrides': ['existing override']}
        (deploy / 'source-manifest.json').write_text(json.dumps(manifest))
        (deploy / 'compose.yml').write_text('name: scmu-production\nservices:\n  db:\n    image: postgres:16-bookworm\n  backend:\n    image: old-backend:old\n    build:\n      context: ..\n  frontend:\n    image: old-frontend:old\nvolumes:\n  uploads:\n')
        return production, artifact, manifest

    def test_plan_checks_manifest_full_prisma_and_unowned_collisions(self):
        self.assertTrue(hasattr(d, 'prepare_plan'), 'plan implementation missing')
        with tempfile.TemporaryDirectory() as tmp:
            production, artifact, manifest = self.fixture(Path(tmp))
            plan = d.prepare_plan(artifact, production)
            self.assertEqual(plan['deleted'], ['old.txt'])
            self.assertEqual(plan['effective']['frontend/nginx.conf'], d.digest(production / 'deploy/nginx.conf'))
            (production / 'old.txt').write_text('drift')
            with self.assertRaises(d.DeployError):
                d.prepare_plan(artifact, production)
            (production / 'old.txt').write_bytes(b'old')
            for files in [
                {'backend/prisma/schema.prisma': b'changed'},
                {'backend/prisma/schema.prisma': b'schema', 'backend/prisma/new.sql': b'new'},
                {'README.md': b'no prisma'},
            ]:
                make_artifact(artifact, files)
                with self.subTest(files=list(files)), self.assertRaises(d.DeployError):
                    d.prepare_plan(artifact, production)
            make_artifact(artifact)
            (production / 'README.md').write_text('not owned')
            with self.assertRaises(d.DeployError):
                d.prepare_plan(artifact, production)
            (production / 'README.md').unlink()
            (production / 'README.md').symlink_to('/etc/passwd')
            with self.assertRaises(d.DeployError):
                d.prepare_plan(artifact, production)

    def test_same_commit_rebuilt_release_is_rejected_before_apply(self):
        with tempfile.TemporaryDirectory() as tmp:
            production, artifact, manifest = self.fixture(Path(tmp))
            manifest['commit'] = 'a' * 40
            (production / 'deploy/source-manifest.json').write_text(json.dumps(manifest))
            with self.assertRaisesRegex(d.DeployError, 'same commit'):
                d.prepare_plan(artifact, production)

    def test_compose_rewrite_only_service_images(self):
        self.assertTrue(hasattr(d, 'rewrite_compose'), 'compose rewrite missing')
        text = 'services:\n  db:\n    image: postgres:16\n  backend:\n    image: old-b:x\n    build:\n      context: ..\n  frontend:\n    image: old-f:x\nvolumes:\n  uploads:\n'
        updated, old = d.rewrite_compose(text, {'backend': 'new-b:y', 'frontend': 'new-f:y'})
        self.assertEqual(old, {'backend': 'old-b:x', 'frontend': 'old-f:x'})
        self.assertEqual(updated, text.replace('old-b:x', 'new-b:y').replace('old-f:x', 'new-f:y'))
        with self.assertRaises(d.DeployError):
            d.rewrite_compose(text.replace('    image: old-b:x\n', ''), {'backend': 'b:x', 'frontend': 'f:x'})

    def test_source_install_and_rollback_preserve_unowned_private_files(self):
        self.assertTrue(hasattr(d, 'install_source'), 'source installation missing')
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            production, artifact, manifest = self.fixture(root)
            plan = d.prepare_plan(artifact, production)
            backup = root / 'application.tar.gz'
            d.backup_application(production, plan, backup)
            os.chmod(backup, 0o600)
            secret = (production / 'deploy/private/production.env').read_bytes()
            d.install_source(production, artifact / 'source.tar.gz', plan)
            self.assertFalse((production / 'old.txt').exists())
            self.assertEqual((production / 'frontend/nginx.conf').read_bytes(), b'local proxy override')
            d.verify_source(production, plan['effective'])
            d.restore_application(production, backup, plan)
            self.assertEqual((production / 'old.txt').read_bytes(), b'old')
            self.assertFalse((production / 'README.md').exists())
            self.assertEqual((production / 'frontend/nginx.conf').read_bytes(), b'old nginx')
            self.assertEqual((production / 'deploy/private/production.env').read_bytes(), secret)
            self.assertEqual(json.loads((production / 'deploy/source-manifest.json').read_text()), manifest)


class HardenedTests(unittest.TestCase):
    def test_health_uses_active_admin_short_jwt_without_bootstrap_credentials(self):
        for bootstrap in (None, b'{"email":"stale","password":"stale"}'):
            with self.subTest(bootstrap=bootstrap), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                if bootstrap is not None:
                    (root / 'deploy/private').mkdir(parents=True)
                    (root / 'deploy/private/bootstrap.json').write_bytes(bootstrap)
                calls = []
                class Recorder:
                    def run(self, args, **kwargs):
                        calls.append((args, kwargs))
                        if args[0] == 'curl':
                            return b'<html>login</html>' if args[-1].endswith('/login') else b'{"status":"ok"}'
                        return b''
                d.Cutover(root, root, {}, Recorder()).health()
                args, kwargs = calls[-1]
                self.assertEqual(args[:5], ['docker', 'exec', 'scmu-production-backend-1', 'node', '-e'])
                self.assertNotIn('stdin', kwargs)
                script = args[-1]
                self.assertIn('findFirst', script)
                self.assertIn("role:'SUPER_ADMIN'", script)
                self.assertIn('isActive:true', script)
                self.assertIn("expiresIn:'3m'", script)
                self.assertIn('userId:user.id', script)
                self.assertNotIn('/api/auth/login', script)
                for route in ('jpt-tariffs', 'routes?limit=20', 'drivers'):
                    self.assertIn('/api/' + route, script)

    def test_conflicting_existing_tag_rejected_before_load(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            release = make_artifact(root)
            calls = []
            class Recorder:
                def run(self, args, **kwargs):
                    calls.append(args)
                    if args[:3] == ['docker', 'image', 'ls']:
                        return ('sha256:' + 'd' * 64 + '\n').encode()
                    if 'inspect' in args:
                        return (release['images']['backend']['id'] + '\n').encode()
                    return b''
            cutover = d.Cutover(root, root, {'release': release}, Recorder())
            with self.assertRaisesRegex(d.DeployError, 'tag conflict'):
                cutover.load_images()
            self.assertFalse(any('load' in c for c in calls))

    def test_rollback_restores_baseline_tags_from_immutable_ids(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            calls = []
            class Recorder:
                def run(self, args, **kwargs): calls.append(args); return b''
            cutover = d.Cutover(root, root, {'old_images': {'backend': 'old-b:x', 'frontend': 'old-f:x'}}, Recorder())
            cutover.baseline = {'backend': 'sha256:old-b', 'frontend': 'sha256:old-f'}
            cutover.start_apps(rollback=True)
            self.assertEqual(calls[:2], [
                ['docker', 'image', 'tag', 'sha256:old-b', 'old-b:x'],
                ['docker', 'image', 'tag', 'sha256:old-f', 'old-f:x']])
            self.assertIn('up', calls[-1])

    def test_backend_startup_contract_rejects_migration_wrappers_and_root(self):
        good = {'Entrypoint': ['docker-entrypoint.sh'], 'Cmd': ['node', 'server.js'], 'User': 'node', 'WorkingDir': '/app/backend'}
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for changes in ({'Cmd': ['npm', 'start']}, {'Entrypoint': ['sh', '-c', 'prisma migrate deploy; node server.js']}, {'User': 'root'}, {'User': '0'}, {'WorkingDir': '/app'}):
                with self.subTest(changes=changes):
                    class Recorder:
                        def run(self, args, **kwargs): return json.dumps([{'Config': {**good, **changes}}]).encode()
                    cutover = d.Cutover(root, root, {'release': {'images': {'backend': {'id': 'sha256:fixture'}}}}, Recorder())
                    with self.assertRaisesRegex(d.DeployError, 'startup'):
                        cutover.validate_startup()
            class GoodRunner:
                def run(self, args, **kwargs):
                    return json.dumps({'services': {'backend': {}}} if 'config' in args else [{'Config': good}]).encode()
            d.Cutover(root, root, {'release': {'images': {'backend': {'id': 'sha256:fixture'}}}}, GoodRunner()).validate_startup()

    def test_source_startup_guard_allows_dormant_migrate_seed_but_rejects_hooks(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            files = {'backend/prisma/schema.prisma': b'schema', 'frontend/nginx.conf': b'nginx',
                     'backend/package.json': json.dumps({'scripts': {'start': 'node server.js', 'migrate': 'prisma migrate deploy', 'seed': 'node prisma/seed.js'}}).encode(),
                     'ops/cicd/Dockerfile.backend': Path(__file__).with_name('Dockerfile.backend').read_bytes()}
            for changes in ({'start': 'prisma migrate deploy && node server.js'}, {'prestart': 'npm run migrate'}, {'poststart': 'node prisma/seed.js'}):
                scripts = {'start': 'node server.js', 'migrate': 'prisma migrate deploy', **changes}
                files['backend/package.json'] = json.dumps({'scripts': scripts}).encode()
                make_artifact(root, files)
                with self.subTest(changes=changes), self.assertRaisesRegex(d.DeployError, 'startup'):
                    d.validate_artifact(root)
            files['backend/package.json'] = json.dumps({'scripts': {'start': 'node server.js', 'migrate': 'prisma migrate deploy', 'seed': 'node prisma/seed.js'}}).encode()
            make_artifact(root, files)
            d.validate_artifact(root)
            files['ops/cicd/Dockerfile.backend'] += b'ENTRYPOINT ["sh", "-c", "prisma migrate deploy"]\n'
            make_artifact(root, files)
            with self.assertRaisesRegex(d.DeployError, 'startup'):
                d.validate_artifact(root)

    def test_compose_overrides_cannot_bypass_image_startup_contract(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for override in ({'command': ['sh', '-c', 'prisma migrate deploy']}, {'entrypoint': ['sh']}, {'user': 'root'}, {'working_dir': '/evil'}):
                with self.subTest(override=override):
                    class Recorder:
                        def run(self, args, **kwargs):
                            if 'config' in args:
                                return json.dumps({'services': {'backend': override}}).encode()
                            return json.dumps([{'Config': {'Entrypoint': ['docker-entrypoint.sh'], 'Cmd': ['node', 'server.js'], 'User': 'node', 'WorkingDir': '/app/backend'}}]).encode()
                    cutover = d.Cutover(root, root, {'release': {'images': {'backend': {'id': 'image'}}}}, Recorder())
                    with self.assertRaisesRegex(d.DeployError, 'startup'):
                        cutover.validate_startup()

    def test_schema_fingerprint_ignores_random_restrict_keys_not_schema_changes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            calls = []
            dumps = [b'\\restrict random1\nCREATE TABLE x (id int);\n\\unrestrict random1\n',
                     b'\\restrict random2\nCREATE TABLE x (id int);\n\\unrestrict random2\n',
                     b'CREATE TABLE x (id text);\n']
            class Recorder:
                def run(self, args, **kwargs): calls.append(args); return dumps.pop(0)
            cutover = d.Cutover(root, root, {}, Recorder())
            first = cutover.schema_fingerprint()
            self.assertEqual(first, cutover.schema_fingerprint())
            self.assertNotEqual(first, cutover.schema_fingerprint())
            self.assertIn('--schema-only', calls[0])
            self.assertIn('--no-owner', calls[0])
            self.assertIn('--no-acl', calls[0])
            self.assertNotIn('-Fc', calls[0])

    def test_schema_change_is_rejected_even_with_unchanged_database_container(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            cutover = d.Cutover(root, root, {})
            cutover.work = root
            cutover.baseline = {'db_container': 'db', 'db': 'image', 'others': {}}
            cutover.schema_before = 'before'
            cutover.schema_fingerprint = lambda: 'after'
            cutover.inspect = lambda target: {'Id': 'db', 'Image': 'image', 'State': {'Running': True}}
            with self.assertRaisesRegex(d.DeployError, 'schema changed'):
                cutover.verify_unchanged()
            self.assertEqual(json.loads((root / 'schema-fingerprints.json').read_text()), {'before': 'before', 'after': 'after'})

    def test_image_archive_rejects_extra_tags_and_unsafe_members(self):
        self.assertTrue(hasattr(d, 'validate_image_archive'), 'image archive validation missing')
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            release = make_artifact(root)
            d.validate_image_archive(root / 'images.tar.gz', release['images'])
            for name, kind in [('../evil', tarfile.REGTYPE), ('a', tarfile.SYMTYPE), ('a', tarfile.CHRTYPE)]:
                with tarfile.open(root / 'images.tar.gz', 'w:gz') as archive:
                    info = tarfile.TarInfo(name)
                    info.type = kind
                    archive.addfile(info, io.BytesIO(b''))
                with self.subTest(name=name, kind=kind), self.assertRaises(d.DeployError):
                    d.validate_image_archive(root / 'images.tar.gz', release['images'])
            with tarfile.open(root / 'images.tar.gz', 'w:gz') as archive:
                data = json.dumps([{'RepoTags': ['scmu-release-backend:old']}]).encode()
                info = tarfile.TarInfo('manifest.json')
                info.size = len(data)
                archive.addfile(info, io.BytesIO(data))
            with self.assertRaises(d.DeployError):
                d.validate_image_archive(root / 'images.tar.gz', release['images'])

    def test_runtime_waits_for_starting_health(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            cutover = d.Cutover(root, root, {'release': {'images': {'backend': {'id': 'b'}, 'frontend': {'id': 'f'}}}})
            counters = {'b': 0, 'f': 0}
            cutover.compose = lambda *args: (b'b' if args[-1] == 'backend' else b'f')
            def inspect(identifier):
                counters[identifier] += 1
                return {'Image': identifier, 'State': {'Running': True, 'Health': {'Status': 'starting' if counters[identifier] == 1 else 'healthy'}}}
            cutover.inspect = inspect
            with patch.object(d.time, 'sleep'):
                cutover.verify_runtime()
            self.assertGreaterEqual(counters['b'], 2)
            self.assertGreaterEqual(counters['f'], 2)

    def test_uploads_readback_rejects_changed_volume(self):
        self.assertTrue(hasattr(d.Cutover, 'verify_uploads'), 'uploads readback missing')
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for prefix, data in [('final', b'original'), ('readback', b'changed')]:
                with tarfile.open(root / (prefix + '-uploads.tar.gz'), 'w:gz') as archive:
                    info = tarfile.TarInfo('./file.txt')
                    info.size = len(data)
                    archive.addfile(info, io.BytesIO(data))
            payload = (root / 'readback-uploads.tar.gz').read_bytes()
            class Recorder:
                def run(self, args, **kwargs):
                    self.args = args
                    kwargs['stdout'].write(payload)
                    return b''
            runner = Recorder()
            cutover = d.Cutover(root, root, {}, runner)
            cutover.work, cutover.db_image = root, 'postgres-fixture'
            with self.assertRaises(d.DeployError):
                cutover.verify_uploads()
            self.assertIn('type=volume,src=scmu-production_uploads,dst=/uploads,readonly', runner.args)

    def test_directory_lock_is_nonblocking(self):
        self.assertTrue(hasattr(d, 'deployment_lock'))
        with tempfile.TemporaryDirectory() as tmp:
            with d.deployment_lock(tmp):
                with self.assertRaises(d.DeployError):
                    with d.deployment_lock(tmp):
                        self.fail('second deployment acquired lock')

    def test_restored_upload_inventory_mismatch_rejects_rehearsal(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'final-db.dump').write_bytes(b'db')
            for name, content in [('final', b'expected'), ('restored-fixture', b'corrupt')]:
                with tarfile.open(root / (name + '-uploads.tar.gz'), 'w:gz') as archive:
                    info = tarfile.TarInfo('./file')
                    info.size = len(content)
                    archive.addfile(info, io.BytesIO(content))
            calls = []
            class Recorder:
                def run(self, args, **kwargs):
                    calls.append(args)
                    if 'psql' in args: return b'5\n'
                    if '-czf' in args:
                        kwargs['stdout'].write((root / 'restored-fixture-uploads.tar.gz').read_bytes())
                    return b''
            cutover = d.Cutover(root, root, {'release': {'commit': 'a' * 40}}, Recorder())
            cutover.work, cutover.db_image = root, 'db-image'
            with self.assertRaisesRegex(d.DeployError, 'restored uploads'):
                cutover.rehearse('final')
            self.assertEqual(calls[-1][:3], ['docker', 'rm', '-f'])

    def test_rehearsal_restores_database_and_uploads_without_network_or_volumes(self):
        self.assertTrue(hasattr(d, 'upload_inventory'), 'upload validation missing')
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'final-db.dump').write_bytes(b'database')
            with tarfile.open(root / 'final-uploads.tar.gz', 'w:gz') as archive:
                info = tarfile.TarInfo('./invoice.pdf')
                info.size = 3
                archive.addfile(info, io.BytesIO(b'pdf'))
            self.assertEqual(d.upload_inventory(root / 'final-uploads.tar.gz'), {'invoice.pdf': hashlib.sha256(b'pdf').hexdigest()})
            class Recorder:
                def __init__(self): self.calls = []
                def run(self, args, **kwargs):
                    self.calls.append(args)
                    if 'stdout' in kwargs:
                        kwargs['stdout'].write((root / 'final-uploads.tar.gz').read_bytes())
                    return b'5\n' if 'psql' in args else b''
            runner = Recorder()
            cutover = d.Cutover(root, root, {'release': {'commit': 'a' * 40}}, runner)
            cutover.work, cutover.db_image = root, 'postgres@sha256:fixture'
            cutover.rehearse('final')
            creation = runner.calls[0]
            self.assertEqual(creation[creation.index('--network') + 1], 'none')
            self.assertNotIn('--mount', creation)
            self.assertIn('/restore-uploads:rw,size=2g', creation)
            ready = next(c for c in runner.calls if 'pg_isready' in c)
            self.assertIn('127.0.0.1', ready)
            self.assertTrue(any('pg_restore' in c and '--exit-on-error' in c for c in runner.calls))
            self.assertTrue(any('tar' in c and '/restore-uploads' in c for c in runner.calls))
            self.assertEqual(runner.calls[-1][:3], ['docker', 'rm', '-f'])


class ExecutionTests(PlanTests):
    def test_default_cli_is_plan_only_without_subprocesses_or_writes(self):
        self.assertTrue(hasattr(d, 'main'), 'CLI missing')
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            production, artifact, _ = self.fixture(root)
            before = {str(p.relative_to(root)): p.read_bytes() for p in root.rglob('*') if p.is_file()}
            output = io.StringIO()
            with patch.object(subprocess, 'run', side_effect=AssertionError('dry run executed process')), patch('sys.stdout', output):
                code = d.main(['--artifact', str(artifact), '--production', str(production), '--backup-root', str(root / 'backups')])
            self.assertEqual(code, 0)
            report = json.loads(output.getvalue())
            self.assertEqual(report['status'], 'planned')
            self.assertFalse(report['applied'])
            self.assertFalse((root / 'backups').exists())
            self.assertEqual(before, {str(p.relative_to(root)): p.read_bytes() for p in root.rglob('*') if p.is_file()})

    def test_command_failure_diagnostics_never_include_output_or_arguments(self):
        self.assertTrue(hasattr(d, 'Runner'), 'safe command runner missing')
        with patch.object(subprocess, 'run', side_effect=subprocess.CalledProcessError(1, ['command', 'SECRET'], output=b'SECRET', stderr=b'SECRET')):
            with self.assertRaises(d.DeployError) as caught:
                d.Runner().run(['command', 'SECRET'])
            self.assertNotIn('SECRET', str(caught.exception))

    def test_newer_main_rejected_before_docker_or_backup(self):
        self.assertTrue(hasattr(d, 'apply_plan'), 'apply implementation missing')
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            production, artifact, _ = self.fixture(root)
            plan = d.prepare_plan(artifact, production)
            class Runner:
                def __init__(self): self.calls = []
                def run(self, args, **kwargs):
                    self.calls.append(args)
                    if args[:2] == ['git', 'ls-remote']:
                        return ('f' * 40 + '\trefs/heads/main\n').encode()
                    raise AssertionError('main rejection occurred too late')
            runner = Runner()
            with self.assertRaises(d.DeployError):
                d.apply_plan(artifact, production, root / 'backups', plan, runner)
            self.assertEqual(len(runner.calls), 1)
            self.assertFalse((root / 'backups').exists())

    def test_preflight_rejects_auth_or_startup_before_stopping(self):
        for failure in ('auth', 'startup'):
            with self.subTest(failure=failure), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                production, artifact, _ = self.fixture(root)
                events = []
                class LocalCutover(d.Cutover):
                    def latest(self): pass
                    def snapshot(self): return {}
                    def load_images(self): pass
                    def validate_startup(self):
                        if failure == 'startup': raise d.DeployError('startup')
                    def auth_smoke(self):
                        if failure == 'auth': raise d.DeployError('auth')
                    def stop_apps(self): events.append('stop')
                report = d.apply_plan(artifact, production, root / 'backups', d.prepare_plan(artifact, production), coordinator=LocalCutover)
                self.assertEqual(report['status'], 'failed')
                self.assertEqual(events, [])
                self.assertFalse((production / 'README.md').exists())

    def test_new_main_after_final_rehearsal_rolls_back_without_install(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            production, artifact, manifest = self.fixture(root)
            events = []
            class LocalCutover(d.Cutover):
                def latest(self):
                    if 'rehearse-final' in events: raise d.DeployError('advanced main')
                def snapshot(self): return {}
                def load_images(self): pass
                def validate_startup(self): pass
                def auth_smoke(self): pass
                def schema_fingerprint(self): return 'schema'
                def backup_data(self, prefix): pass
                def rehearse(self, prefix): events.append('rehearse-' + prefix)
                def stop_apps(self): events.append('stop')
                def start_apps(self, rollback=False): events.append('old' if rollback else 'new')
                def health(self): pass
                def verify_runtime(self, rollback=False): pass
                def verify_unchanged(self): pass
            with patch.object(d, 'install_source', side_effect=AssertionError('must not install obsolete main')):
                report = d.apply_plan(artifact, production, root / 'backups', d.prepare_plan(artifact, production), coordinator=LocalCutover)
            self.assertEqual(report['status'], 'rolled_back')
            self.assertIn('old', events)
            self.assertNotIn('new', events)
            self.assertEqual(d.read_json(production / 'deploy/source-manifest.json'), manifest)

    def test_apply_success_and_post_stop_rollback_sequence(self):
        self.assertTrue(hasattr(d, 'Cutover'), 'cutover coordinator missing')
        for fail in (False, True):
            with self.subTest(fail=fail), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                production, artifact, manifest = self.fixture(root)
                plan = d.prepare_plan(artifact, production)
                events = []
                class LocalCutover(d.Cutover):
                    def latest(self): events.append('latest')
                    def snapshot(self): events.append('snapshot'); return {'backend': 'old-b-id', 'frontend': 'old-f-id', 'db': 'db-id', 'others': {}}
                    def load_images(self): events.append('load')
                    def validate_startup(self): events.append('startup')
                    def auth_smoke(self): events.append('auth-preflight')
                    def schema_fingerprint(self): events.append('schema'); return 'schema-fixture'
                    def backup_data(self, prefix):
                        events.append('backup-' + prefix)
                        for name in ('db.dump', 'uploads.tar.gz'):
                            with d.private_file(self.work / (prefix + '-' + name)) as stream:
                                stream.write(b'test')
                    def rehearse(self, prefix): events.append('rehearse-' + prefix)
                    def stop_apps(self): events.append('stop')
                    def start_apps(self, rollback=False): events.append('start-old' if rollback else 'start-new')
                    def health(self):
                        events.append('health')
                        if fail and 'start-old' not in events:
                            raise d.DeployError('injected post-stop failure')
                    def verify_runtime(self, rollback=False): events.append('verify-old' if rollback else 'verify-new')
                    def verify_unchanged(self): events.append('unchanged')
                report = d.apply_plan(artifact, production, root / 'backups', plan, coordinator=LocalCutover)
                self.assertEqual(report['status'], 'rolled_back' if fail else 'deployed')
                self.assertTrue(events.index('rehearse-preflight') < events.index('stop'))
                self.assertTrue(events.index('stop') < events.index('backup-final'))
                self.assertTrue(events.index('rehearse-final') < events.index('start-new'))
                self.assertIn('startup', events)
                self.assertIn('auth-preflight', events)
                self.assertTrue(events.index('startup') < events.index('stop'))
                self.assertTrue(events.index('auth-preflight') < events.index('stop'))
                self.assertTrue(events.index('schema') < events.index('stop'))
                self.assertEqual(events.count('latest'), 3)
                self.assertEqual(events[events.index('rehearse-final') + 1], 'latest')
                self.assertEqual(json.loads((Path(report['backup']) / 'schema-fingerprints.json').read_text())['before'], 'schema-fixture')
                self.assertEqual(events[-1], 'unchanged')
                if fail:
                    self.assertIn('start-old', events)
                    self.assertFalse((production / 'README.md').exists())
                    self.assertEqual(json.loads((production / 'deploy/source-manifest.json').read_text()), manifest)
                else:
                    self.assertNotIn('start-old', events)
                    self.assertEqual(json.loads((production / 'deploy/source-manifest.json').read_text())['sha256'], plan['effective'])
                work = Path(report['backup'])
                self.assertEqual(work.stat().st_mode & 0o777, 0o700)
                self.assertEqual((work / 'application.tar.gz').stat().st_mode & 0o777, 0o600)
                saved = json.loads((work / 'report.json').read_text())
                self.assertEqual(saved['status'], report['status'])


if __name__ == '__main__':
    unittest.main()
