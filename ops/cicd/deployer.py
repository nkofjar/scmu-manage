#!/usr/bin/env python3
"""Fail-closed SCMU release executor. Plan-only unless --apply is explicit.

The trusted caller must verify GitHub run approval and artifact provenance.
This executor independently checks main, artifact digests and production state.
The executor never invokes migrations: fixed direct-node startup and schema
fingerprints are bounded guards, not proof that arbitrary approved application
code cannot write. Live database contents are not compared under traffic.
All diagnostics deliberately omit child output.
"""
from pathlib import Path
import hashlib
import json
import re
import tarfile
import os
import tempfile
import argparse
import contextlib
from datetime import datetime, timezone
import fcntl
import shutil
import signal
import subprocess
import sys
import time
import uuid

REPOSITORY = 'https://github.com/nkofjar/scmu-manage.git'
HEX64 = re.compile(r'[0-9a-f]{64}\Z')
HEX40 = re.compile(r'[0-9a-f]{40}\Z')
MAX_SOURCE = 1024 * 1024 * 1024


def digest(path):
    with Path(path).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def read_json(path):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise DeployError('duplicate JSON key')
            result[key] = value
        return result
    try:
        return json.loads(Path(path).read_text(), object_pairs_hook=unique)
    except (OSError, ValueError, UnicodeError):
        raise DeployError('invalid JSON document') from None


def source_inventory(path):
    result, seen, size = {}, set(), 0
    try:
        with tarfile.open(path, 'r:gz') as archive:
            for item in archive:
                name = source_path(item.name.rstrip('/') if item.isdir() else item.name)
                if name in seen or len(seen) >= 50000:
                    raise DeployError('duplicate or excessive source members')
                seen.add(name)
                if item.isdir():
                    continue
                if not item.isfile() or item.mode & 0o7000 or item.size < 0:
                    raise DeployError('special source member')
                size += item.size
                if size > MAX_SOURCE:
                    raise DeployError('source archive exceeds size limit')
                stream = archive.extractfile(item)
                if stream is None:
                    raise DeployError('missing source member')
                with stream:
                    result[name] = hashlib.file_digest(stream, 'sha256').hexdigest()
    except (OSError, tarfile.TarError):
        raise DeployError('invalid source archive') from None
    if not result:
        raise DeployError('empty source archive')
    for name in result:
        if any(str(p) in result for p in Path(name).parents if str(p) != '.'):
            raise DeployError('source file directory conflict')
    return result


def archive_name(name):
    if not isinstance(name, str) or name.startswith('/') or '\\' in name or '\x00' in name:
        raise DeployError('unsafe archive member')
    parts = name.rstrip('/').split('/')
    if any(p in ('', '.', '..') for p in parts):
        raise DeployError('unsafe archive member')
    return '/'.join(parts)


def validate_image_archive(path, images):
    """Reject traversal, links and tags outside this release before docker load."""
    seen, manifest, total = set(), None, 0
    try:
        with tarfile.open(path, 'r:gz') as archive:
            for item in archive:
                name = archive_name(item.name)
                if name in seen or len(seen) >= 100000 or not (item.isfile() or item.isdir()) or item.mode & 0o7000:
                    raise DeployError('unsafe image archive member')
                seen.add(name)
                total += item.size
                if total > 32 * 1024 ** 3:
                    raise DeployError('image archive exceeds size limit')
                if name == 'manifest.json':
                    if not item.isfile() or item.size > 1024 * 1024:
                        raise DeployError('invalid docker image manifest')
                    stream = archive.extractfile(item)
                    if stream is None:
                        raise DeployError('missing docker image manifest')
                    with stream:
                        manifest = json.load(stream)
        if not isinstance(manifest, list) or len(manifest) != 2:
            raise DeployError('expected exactly two saved images')
        tags = []
        for entry in manifest:
            if not isinstance(entry, dict) or not isinstance(entry.get('RepoTags'), list):
                raise DeployError('invalid saved image tags')
            tags.extend(entry['RepoTags'])
            archive_name(entry['Config'])
            for layer in entry['Layers']:
                archive_name(layer)
        if len(tags) != 2 or set(tags) != {value['tag'] for value in images.values()}:
            raise DeployError('saved image tags differ from release')
    except (OSError, tarfile.TarError, ValueError, KeyError, TypeError):
        raise DeployError('invalid image archive') from None


def upload_inventory(path):
    result, seen = {}, set()
    try:
        with tarfile.open(path, 'r:gz') as archive:
            for item in archive:
                name = item.name[2:] if item.name.startswith('./') else item.name
                if name in ('', '.') and item.isdir():
                    continue
                name = archive_name(name)
                if name in seen or not (item.isfile() or item.isdir()) or item.mode & 0o7000:
                    raise DeployError('unsafe upload backup member')
                seen.add(name)
                if item.isfile():
                    stream = archive.extractfile(item)
                    if stream is None:
                        raise DeployError('unreadable upload backup')
                    with stream:
                        h = hashlib.sha256()
                        while chunk := stream.read(1024 * 1024):
                            h.update(chunk)
                        result[name] = h.hexdigest()
    except (OSError, tarfile.TarError):
        raise DeployError('invalid upload backup') from None
    return result


def validate_artifact(root):
    root = Path(root)
    for name in ('release.json', 'source.tar.gz', 'images.tar.gz'):
        path = root / name
        if path.is_symlink() or not path.is_file():
            raise DeployError('missing regular artifact file')
    release = read_json(root / 'release.json')
    if not isinstance(release, dict) or type(release.get('schema')) is not int or release['schema'] != 1:
        raise DeployError('unsupported release schema')
    if release.get('repository') != 'nkofjar/scmu-manage' or not isinstance(release.get('commit'), str) or not HEX40.fullmatch(release['commit']):
        raise DeployError('invalid release identity')
    images = release.get('images')
    if not isinstance(images, dict) or set(images) != {'backend', 'frontend'}:
        raise DeployError('invalid release images')
    for service, image in images.items():
        if not isinstance(image, dict) or image.get('tag') != f'scmu-ci-{service}:{release["commit"]}':
            raise DeployError('invalid image tag')
        if not isinstance(image.get('id'), str) or not re.fullmatch(r'sha256:[0-9a-f]{64}', image['id']):
            raise DeployError('invalid image identity')
    for key, filename in [('source_sha256', 'source.tar.gz'), ('images_sha256', 'images.tar.gz')]:
        expected = release.get(key)
        if not isinstance(expected, str) or not HEX64.fullmatch(expected) or digest(root / filename) != expected:
            raise DeployError('artifact digest mismatch')
    validate_image_archive(root / 'images.tar.gz', images)
    source = source_inventory(root / 'source.tar.gz')
    # This fixed reviewed runtime recipe uses direct node, not npm lifecycle
    # hooks. Dormant migrate/seed commands remain available for manual work.
    if source.get('ops/cicd/Dockerfile.backend') != '1b72b2c4c02a9b02e33ad7401dec23156a80c4a6e10ad1fa7d899620395e044e':
        raise DeployError('backend startup Dockerfile differs from approved runtime')
    try:
        with tarfile.open(root / 'source.tar.gz', 'r:gz') as archive:
            stream = archive.extractfile('backend/package.json')
            if stream is None:
                raise ValueError
            with stream:
                scripts = json.load(stream).get('scripts', {})
        if not isinstance(scripts, dict) or scripts.get('start') != 'node server.js' or any(scripts.get(k) for k in ('prestart', 'poststart')):
            raise ValueError
    except (KeyError, ValueError, TypeError, AttributeError):
        raise DeployError('backend startup scripts are not approved') from None
    return {'release': release, 'source': source}


class DeployError(Exception):
    """Public, secret-free rejection reason."""


def source_path(name):
    if not isinstance(name, str) or not name or '\\' in name or '\x00' in name:
        raise DeployError('invalid source path')
    parts = name.split('/')
    if name.startswith('/') or any(p in ('', '.', '..') for p in parts):
        raise DeployError('unsafe source path')
    if parts[0] == 'deploy' or any(p in ('.git', 'node_modules', 'uploads', 'private', '.ssh') for p in parts):
        raise DeployError('protected source path')
    if any(p.startswith('.env') and p != '.env.example' for p in parts):
        raise DeployError('environment file in source')
    return name


def safe_target(root, name):
    """Never follow a link in any destination component, including leaf."""
    path = Path(root)
    for part in name.split('/'):
        if part in ('', '.', '..'):
            raise DeployError('unsafe destination')
        path = path / part
        if path.is_symlink():
            raise DeployError('symlink in destination')
    return path


def verify_source(root, hashes):
    if not isinstance(hashes, dict) or not hashes:
        raise DeployError('missing source manifest hashes')
    for name, expected in hashes.items():
        source_path(name)
        path = safe_target(root, name)
        if not isinstance(expected, str) or not HEX64.fullmatch(expected) or not path.is_file() or digest(path) != expected:
            raise DeployError('production source differs from manifest')


def rewrite_compose(text, images):
    """Conservative surgical editor; reject unsupported formatting, never emit env."""
    lines, service, in_services, found = text.splitlines(keepends=True), None, False, {}
    for i, line in enumerate(lines):
        if re.fullmatch(r'services:\s*\n?', line):
            in_services = True
            continue
        if line and not line[0].isspace() and not line.startswith('#'):
            in_services, service = False, None
        if in_services:
            match = re.fullmatch(r'  ([a-zA-Z0-9_-]+):\s*\n?', line)
            if match:
                service = match[1]
            if service in images and line.startswith('    image:'):
                match = re.fullmatch(r'    image: ([a-zA-Z0-9_./:@-]+)\s*\n?', line)
                if not match or service in found:
                    raise DeployError('unsupported compose image declaration')
                found[service] = match[1]
                lines[i] = f'    image: {images[service]}\n'
    if set(found) != set(images):
        raise DeployError('compose service image missing')
    return ''.join(lines), found


def prepare_plan(artifact, production):
    checked = validate_artifact(artifact)
    production = Path(production)
    if production.is_symlink() or not production.is_dir():
        raise DeployError('invalid production directory')
    manifest_path = safe_target(production, 'deploy/source-manifest.json')
    manifest = read_json(manifest_path)
    if not isinstance(manifest, dict) or manifest.get('repository') != REPOSITORY or not HEX40.fullmatch(str(manifest.get('commit', ''))):
        raise DeployError('invalid deployed manifest identity')
    if manifest['commit'] == checked['release']['commit']:
        raise DeployError('same commit redeployment is not permitted')
    old = manifest.get('sha256')
    verify_source(production, old)
    desired = checked['source']
    prisma = lambda mapping: {p: h for p, h in mapping.items() if p == 'backend/prisma' or p.startswith('backend/prisma/')}
    if not prisma(old) or prisma(old) != prisma(desired):
        raise DeployError('backend/prisma changes require manual deployment')
    for name in desired:
        path = safe_target(production, name)
        if name not in old and path.exists():
            raise DeployError('new source would overwrite unowned path')
        for parent in path.parents:
            if parent == production:
                break
            if parent.exists() and not parent.is_dir():
                raise DeployError('source parent is not directory')
    override = safe_target(production, 'deploy/nginx.conf')
    if 'frontend/nginx.conf' not in desired or not override.is_file():
        raise DeployError('required nginx override missing')
    effective = dict(desired)
    effective['frontend/nginx.conf'] = digest(override)
    compose_path = safe_target(production, 'deploy/compose.yml')
    text = compose_path.read_text()
    updated, prior_images = rewrite_compose(text, {s: v['tag'] for s, v in checked['release']['images'].items()})
    safe_target(production, 'deploy/private/production.env')
    if not (production / 'deploy/private/production.env').is_file():
        raise DeployError('production environment missing')
    return {**checked, 'manifest': manifest, 'effective': effective, 'deleted': sorted(set(old) - set(desired)),
            'compose': updated, 'old_images': prior_images, 'compose_sha256': digest(compose_path),
            'manifest_sha256': digest(manifest_path), 'override_sha256': digest(override)}


def private_paths(production):
    """Hash env files and all private configuration, without disclosing content."""
    result = set()
    for base, dirs, files in os.walk(production, followlinks=False):
        dirs[:] = [n for n in dirs if n not in ('node_modules', '.git', 'uploads')]
        for name in files:
            path = Path(base) / name
            rel = path.relative_to(production).as_posix()
            if rel.startswith('deploy/private/') or (name.startswith('.env') and name != '.env.example'):
                safe_target(production, rel)
                if not path.is_file():
                    raise DeployError('invalid private file')
                result.add(rel)
        for name in dirs:
            if (Path(base) / name).is_symlink():
                if str((Path(base) / name).relative_to(production)).startswith('deploy/private'):
                    raise DeployError('private directory symlink')
    return {p: digest(Path(production) / p) for p in sorted(result)}


def backup_application(production, plan, destination):
    names = set(plan['manifest']['sha256']) | set(private_paths(production))
    for path in (Path(production) / 'deploy').rglob('*'):
        rel = path.relative_to(production).as_posix()
        safe_target(production, rel)
        if path.is_file():
            names.add(rel)
        elif not path.is_dir():
            raise DeployError('special deploy file')
    with private_file(destination, 'wb') as stream:
        with tarfile.open(fileobj=stream, mode='w:gz') as archive:
            for name in sorted(names):
                path = safe_target(production, name)
                if not path.is_file():
                    raise DeployError('backup input is not regular file')
                archive.add(path, arcname=name, recursive=False)


def private_file(path, mode='wb'):
    fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
    return os.fdopen(fd, mode)


def atomic_write(path, data, mode=0o644):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temp = tempfile.mkstemp(prefix='.scmu-write-', dir=path.parent)
    try:
        with os.fdopen(fd, 'wb') as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.chmod(temp, mode)
        os.replace(temp, path)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)


def install_source(production, archive_path, plan):
    if source_inventory(archive_path) != plan['source']:
        raise DeployError('source changed after validation')
    with tarfile.open(archive_path, 'r:gz') as archive:
        for item in archive:
            if item.isfile():
                stream = archive.extractfile(item)
                if stream is None:
                    raise DeployError('source read failed')
                with stream:
                    data = stream.read()
                if hashlib.sha256(data).hexdigest() != plan['source'][item.name]:
                    raise DeployError('source member digest mismatch')
                atomic_write(safe_target(production, item.name), data, 0o755 if item.mode & 0o111 else 0o644)
    for name in plan['deleted']:
        safe_target(production, name).unlink()
    override = safe_target(production, 'deploy/nginx.conf')
    if digest(override) != plan['override_sha256']:
        raise DeployError('nginx override changed')
    atomic_write(safe_target(production, 'frontend/nginx.conf'), override.read_bytes())
    verify_source(production, plan['effective'])


def restore_application(production, backup, plan):
    # Deliberately restore only owned source + exact compose and manifest. Never
    # replace live private config, database or upload volume during rollback.
    restore = set(plan['manifest']['sha256']) | {'deploy/compose.yml', 'deploy/source-manifest.json'}
    with tarfile.open(backup, 'r:gz') as archive:
        members = {item.name: item for item in archive if item.isfile()}
        if not restore.issubset(members):
            raise DeployError('application backup incomplete')
        for name in sorted(restore):
            stream = archive.extractfile(members[name])
            if stream is None:
                raise DeployError('application backup unreadable')
            with stream:
                atomic_write(safe_target(production, name), stream.read(), members[name].mode & 0o777)
    for name in set(plan['source']) - set(plan['manifest']['sha256']):
        path = safe_target(production, name)
        if path.exists():
            path.unlink()
    verify_source(production, plan['manifest']['sha256'])


class Runner:
    def run(self, args, *, stdin=None, stdout=None, timeout=180):
        try:
            completed = subprocess.run(args, stdin=stdin, stdout=stdout if stdout is not None else subprocess.PIPE,
                                       stderr=subprocess.PIPE, timeout=timeout, check=True,
                                       env={**os.environ, 'GIT_TERMINAL_PROMPT': '0'})
            return completed.stdout or b''
        except (OSError, subprocess.SubprocessError):
            raise DeployError('external command failed or timed out (output withheld)') from None


class Cutover:
    DB = 'scmu-production-db-1'
    USER = 'scmu'
    DATABASE = 'scmu_production'
    UPLOADS = 'scmu-production_uploads'

    def __init__(self, artifact, production, plan, runner=None):
        self.artifact, self.production, self.plan = Path(artifact), Path(production), plan
        self.runner = runner or Runner()
        self.work = None
        self.baseline = None
        self.private = private_paths(self.production)
        self.db_image = None

    def run(self, args, **kwargs):
        return self.runner.run(args, **kwargs)

    def compose(self, *args):
        return self.run(['docker', 'compose', '--env-file', str(self.production / 'deploy/private/production.env'),
                         '--project-name', 'scmu-production', '-f', str(self.production / 'deploy/compose.yml'), *args], timeout=300)

    def latest(self):
        result = self.run(['git', 'ls-remote', REPOSITORY, 'refs/heads/main'], timeout=60).decode().split()
        if result != [self.plan['release']['commit'], 'refs/heads/main']:
            raise DeployError('release commit is not current main')

    def inspect(self, target):
        data = json.loads(self.run(['docker', 'inspect', target]))
        if len(data) != 1:
            raise DeployError('container inspection ambiguous')
        return data[0]

    def snapshot(self):
        ids = self.run(['docker', 'ps', '-aq']).decode().split()
        others, result = {}, {}
        for identifier in ids:
            obj = self.inspect(identifier)
            labels = obj.get('Config', {}).get('Labels', {}) or {}
            service = labels.get('com.docker.compose.service')
            ours = labels.get('com.docker.compose.project') == 'scmu-production' and service in ('backend', 'frontend', 'db')
            if ours:
                if service in result or not obj['State']['Running']:
                    raise DeployError('production service missing or ambiguous')
                result[service] = obj['Image']
                if service == 'db':
                    if obj['Name'] != '/' + self.DB:
                        raise DeployError('unexpected database container')
                    result['db_container'] = obj['Id']
                    self.db_image = obj['Image']
                if service == 'backend':
                    mounts = [m for m in obj['Mounts'] if m['Destination'] == '/app/backend/uploads']
                    if len(mounts) != 1 or mounts[0].get('Name') != self.UPLOADS:
                        raise DeployError('unexpected production uploads mount')
            else:
                others[obj['Name']] = {'id': obj['Id'], 'running': obj['State']['Running']}
        if not {'backend', 'frontend', 'db'}.issubset(result):
            raise DeployError('production services not found')
        result['others'] = others
        for service in ('backend', 'frontend'):
            actual = self.run(['docker', 'image', 'inspect', '--format', '{{.Id}}', self.plan['old_images'][service]]).decode().strip()
            if actual != result[service]:
                raise DeployError('compose image differs from running service')
        config = json.loads(self.compose('config', '--format', 'json'))
        if set(config.get('services', {})) != {'db', 'backend', 'frontend'}:
            raise DeployError('unexpected compose services')
        for service in ('backend', 'frontend'):
            if config['services'][service]['image'] != self.plan['old_images'][service]:
                raise DeployError('compose image mismatch')
        return result

    def load_images(self):
        if digest(self.artifact / 'images.tar.gz') != self.plan['release']['images_sha256']:
            raise DeployError('image archive changed')
        # ls returns success with no rows for an absent tag, unlike inspect:
        # daemon/permission failures must never be mistaken for absence.
        for image in self.plan['release']['images'].values():
            existing = self.run(['docker', 'image', 'ls', '--no-trunc', '--quiet', '--filter', 'reference=' + image['tag']]).decode().split()
            if existing and set(existing) != {image['id']}:
                raise DeployError('incoming image tag conflict')
        self.run(['docker', 'image', 'load', '--input', str(self.artifact / 'images.tar.gz')], timeout=900)
        for image in self.plan['release']['images'].values():
            actual = self.run(['docker', 'image', 'inspect', '--format', '{{.Id}}', image['tag']]).decode().strip()
            if actual != image['id']:
                raise DeployError('loaded image identity mismatch')

    def validate_startup(self):
        objects = json.loads(self.run(['docker', 'image', 'inspect', self.plan['release']['images']['backend']['id']]))
        expected = {'Entrypoint': ['docker-entrypoint.sh'], 'Cmd': ['node', 'server.js'],
                    'User': 'node', 'WorkingDir': '/app/backend'}
        if not isinstance(objects, list) or len(objects) != 1 or any(objects[0].get('Config', {}).get(k) != v for k, v in expected.items()):
            raise DeployError('backend image startup contract mismatch')
        service = json.loads(self.compose('config', '--format', 'json'))['services']['backend']
        overrides = {'entrypoint': expected['Entrypoint'], 'command': expected['Cmd'],
                     'user': expected['User'], 'working_dir': expected['WorkingDir']}
        if any(service.get(k) is not None and service[k] != v for k, v in overrides.items()):
            raise DeployError('compose backend startup override mismatch')

    def schema_fingerprint(self):
        schema = self.run(['docker', 'exec', self.DB, 'pg_dump', '-U', self.USER, '-d', self.DATABASE,
                           '--schema-only', '--no-owner', '--no-acl'], timeout=120)
        # Newer pg_dump inserts a random psql guard key per invocation. Strip
        # only those standalone directives, never DDL or application contents.
        normalized = re.sub(rb'(?m)^\\(?:un)?restrict [A-Za-z0-9]+\r?\n?', b'', schema)
        return hashlib.sha256(normalized).hexdigest()

    def backup_data(self, prefix):
        dump = self.work / (prefix + '-db.dump')
        with private_file(dump) as stream:
            self.run(['docker', 'exec', self.DB, 'pg_dump', '-U', self.USER, '-d', self.DATABASE, '-Fc', '--no-owner', '--no-acl'], stdout=stream, timeout=600)
        if dump.stat().st_size == 0:
            raise DeployError('empty database dump')
        # Mount only the production upload volume read-only, never docker.sock.
        with private_file(self.work / (prefix + '-uploads.tar.gz')) as stream:
            self.run(['docker', 'run', '--rm', '--network', 'none', '--read-only', '--user', '0:0',
                      '--mount', f'type=volume,src={self.UPLOADS},dst=/uploads,readonly',
                      '--entrypoint', 'tar', self.db_image, '-czf', '-', '-C', '/uploads', '.'], stdout=stream, timeout=600)
        inventory = upload_inventory(self.work / (prefix + '-uploads.tar.gz'))
        write_report(self.work / (prefix + '-uploads-sha256.json'), inventory)

    def rehearse(self, prefix):
        name = 'scmu-ci-restore-' + self.plan['release']['commit'][:12]
        created = False
        try:
            self.run(['docker', 'run', '-d', '--name', name, '--network', 'none', '--read-only',
                      '--tmpfs', '/var/lib/postgresql/data:rw,size=2g', '--tmpfs', '/var/run/postgresql:rw,size=16m',
                      '--tmpfs', '/tmp:rw,size=16m', '--tmpfs', '/restore-uploads:rw,size=2g', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust',
                      '-e', 'POSTGRES_USER=' + self.USER, '-e', 'POSTGRES_DB=' + self.DATABASE, self.db_image])
            created = True
            deadline = time.monotonic() + 90
            while True:
                try:
                    self.run(['docker', 'exec', name, 'pg_isready', '-h', '127.0.0.1', '-U', self.USER, '-d', self.DATABASE], timeout=10)
                    break
                except DeployError:
                    if time.monotonic() >= deadline:
                        raise DeployError('restore database did not become ready') from None
                    time.sleep(1)
            with (self.work / (prefix + '-db.dump')).open('rb') as stream:
                self.run(['docker', 'exec', '-i', name, 'pg_restore', '-U', self.USER, '-d', self.DATABASE,
                          '--exit-on-error', '--no-owner', '--no-acl'], stdin=stream, timeout=600)
            result = self.run(['docker', 'exec', name, 'psql', '-U', self.USER, '-d', self.DATABASE,
                               '-Atc', "SELECT count(*) FROM pg_tables WHERE schemaname='public'"], timeout=30).decode().strip()
            if not result.isdigit() or int(result) < 1:
                raise DeployError('restored database has no application tables')
            upload_inventory(self.work / (prefix + '-uploads.tar.gz'))
            with (self.work / (prefix + '-uploads.tar.gz')).open('rb') as stream:
                self.run(['docker', 'exec', '-i', name, 'tar', '-xzf', '-', '--no-same-owner', '-C', '/restore-uploads'], stdin=stream, timeout=300)
            readback = self.work / (prefix + '-restored-uploads.tar.gz')
            with private_file(readback) as stream:
                self.run(['docker', 'exec', name, 'tar', '-czf', '-', '-C', '/restore-uploads', '.'], stdout=stream, timeout=300)
            if upload_inventory(readback) != upload_inventory(self.work / (prefix + '-uploads.tar.gz')):
                raise DeployError('restored uploads differ from backup')
        finally:
            if created:
                self.run(['docker', 'rm', '-f', name], timeout=30)

    def stop_apps(self):
        self.compose('stop', '--timeout', '30', 'frontend', 'backend')

    def start_apps(self, rollback=False):
        if rollback:
            # Never trust mutable names for rollback: restore each name from
            # the exact running image ID captured before loading the release.
            for service in ('backend', 'frontend'):
                self.run(['docker', 'image', 'tag', self.baseline[service], self.plan['old_images'][service]])
        # --no-build and --pull never prevent an accidental rebuild or substitution.
        self.compose('up', '-d', '--no-build', '--pull', 'never', '--no-deps', 'backend', 'frontend')

    def health(self):
        checks = [('http://127.0.0.1:3180/health', True),
                  ('https://app.scmulogistics.co.id/health', True),
                  ('https://app.scmulogistics.co.id/login', False)]
        deadline = time.monotonic() + 150
        while True:
            try:
                for url, is_health in checks:
                    body = self.run(['curl', '--fail', '--silent', '--show-error', '--max-time', '15', '--noproxy', '*', url], timeout=20)
                    if is_health:
                        data = json.loads(body)
                        if not isinstance(data, dict) or data.get('status') not in ('ok', 'healthy'):
                            raise DeployError('invalid health response')
                    elif b'<html' not in body.lower() and b'<!doctype html' not in body.lower():
                        raise DeployError('invalid login response')
                break
            except (DeployError, ValueError):
                if time.monotonic() >= deadline:
                    raise DeployError('application health checks failed') from None
                time.sleep(3)
        self.auth_smoke()

    def auth_smoke(self):
        # Sign only inside the backend; neither JWT_SECRET nor the 3-minute JWT
        # leaves exec. Bootstrap credentials may be missing or long obsolete.
        script = r"""const assert=require('node:assert/strict');const {PrismaClient}=require('@prisma/client'),p=new PrismaClient();(async()=>{const user=await p.user.findFirst({where:{isActive:true,role:'SUPER_ADMIN'},select:{id:true,role:true}});assert(user);const token=require('jsonwebtoken').sign({userId:user.id},process.env.JWT_SECRET,{expiresIn:'3m'});const base='http://frontend';for(const path of ['/api/auth/me','/api/journeys','/api/bl-register','/api/jpt-tariffs','/api/routes?limit=20','/api/fleet','/api/drivers']){const r=await fetch(base+path,{headers:{Authorization:'Bearer '+token}});assert.equal(r.status,200);await r.json();}assert.equal((await fetch(base+'/api/auth/me')).status,401);})().catch(()=>{process.exitCode=1}).finally(()=>p.$disconnect());"""
        self.run(['docker', 'exec', 'scmu-production-backend-1', 'node', '-e', script], timeout=60)

    def verify_runtime(self, rollback=False):
        for service in ('backend', 'frontend'):
            ids = self.compose('ps', '-q', service).decode().split()
            if len(ids) != 1:
                raise DeployError('application container missing')
            expected = self.baseline[service] if rollback else self.plan['release']['images'][service]['id']
            deadline = time.monotonic() + 150
            while True:
                obj = self.inspect(ids[0])
                if obj['Image'] != expected or not obj['State']['Running']:
                    raise DeployError('application image or running state mismatch')
                health = obj['State'].get('Health', {}).get('Status')
                if health == 'healthy':
                    break
                if health != 'starting' or time.monotonic() >= deadline:
                    raise DeployError('application container health failed')
                time.sleep(2)

    def verify_uploads(self):
        final = self.work / 'final-uploads.tar.gz'
        if not final.is_file():
            # A partial stop can fail before the final snapshot exists.
            return
        fd, filename = tempfile.mkstemp(prefix='uploads-readback-', dir=self.work)
        try:
            with os.fdopen(fd, 'wb') as stream:
                self.run(['docker', 'run', '--rm', '--network', 'none', '--read-only', '--user', '0:0',
                          '--mount', f'type=volume,src={self.UPLOADS},dst=/uploads,readonly',
                          '--entrypoint', 'tar', self.db_image, '-czf', '-', '-C', '/uploads', '.'], stdout=stream, timeout=600)
            if upload_inventory(filename) != upload_inventory(final):
                raise DeployError('uploads differ from final backup')
        finally:
            os.unlink(filename)

    def verify_unchanged(self):
        self.verify_uploads()
        if private_paths(self.production) != self.private:
            raise DeployError('private configuration changed')
        db = self.inspect(self.DB)
        if db['Id'] != self.baseline['db_container'] or db['Image'] != self.baseline['db'] or not db['State']['Running']:
            raise DeployError('database container changed')
        after = self.schema_fingerprint()
        write_report(self.work / 'schema-fingerprints.json', {'before': self.schema_before, 'after': after})
        if after != self.schema_before:
            raise DeployError('database schema changed')
        for name, expected in self.baseline['others'].items():
            obj = self.inspect(name)
            if obj['Id'] != expected['id'] or obj['State']['Running'] != expected['running']:
                raise DeployError('unrelated container changed')


@contextlib.contextmanager
def deployment_lock(production):
    # Flock the existing directory: plan-only creates no lock file and apply
    # does not modify production merely to acquire the lock.
    fd = os.open(production, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise DeployError('another production deployment is active') from None
        yield
    finally:
        os.close(fd)


def write_report(path, report):
    atomic_write(path, (json.dumps(report, sort_keys=True, indent=2) + '\n').encode(), 0o600)


def apply_plan(artifact, production, backup_root, plan, runner=None, coordinator=Cutover):
    production, artifact, backup_root = Path(production), Path(artifact), Path(backup_root)
    with deployment_lock(production):
        if prepare_plan(artifact, production) != plan:
            raise DeployError('deployment state changed after plan')
        cutover = coordinator(artifact, production, plan, runner)
        cutover.latest()
        if backup_root.is_symlink() or production == backup_root or production in backup_root.parents:
            raise DeployError('unsafe backup directory')
        backup_root.mkdir(parents=True, exist_ok=True, mode=0o700)
        work = backup_root / (datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ') + '-' + plan['release']['commit'][:12] + '-' + uuid.uuid4().hex[:8])
        work.mkdir(mode=0o700)
        cutover.work = work
        report = {'schema': 1, 'status': 'preparing', 'applied': False, 'commit': plan['release']['commit'], 'backup': str(work)}
        stopped = False
        try:
            # Stage verified copies in a private directory to remove artifact
            # replacement races while preparing and stopping production.
            staged = work / 'artifact'
            staged.mkdir(mode=0o700)
            for filename in ('release.json', 'source.tar.gz', 'images.tar.gz'):
                with (artifact / filename).open('rb') as src, private_file(staged / filename) as dst:
                    shutil.copyfileobj(src, dst)
            if validate_artifact(staged) != {'release': plan['release'], 'source': plan['source']}:
                raise DeployError('artifact changed while staging')
            cutover.artifact = staged
            cutover.baseline = cutover.snapshot()
            cutover.load_images()
            cutover.validate_startup()
            cutover.auth_smoke()
            cutover.schema_before = cutover.schema_fingerprint()
            write_report(work / 'schema-fingerprints.json', {'before': cutover.schema_before})
            backup_application(production, plan, work / 'application.tar.gz')
            cutover.backup_data('preflight')
            cutover.rehearse('preflight')
            cutover.latest()
            if prepare_plan(staged, production) != plan or private_paths(production) != cutover.private:
                raise DeployError('production changed during preflight')
            # Set before invoking stop: partial stop failures must also roll back.
            stopped = True
            cutover.stop_apps()
            cutover.backup_data('final')
            cutover.rehearse('final')
            cutover.latest()
            install_source(production, staged / 'source.tar.gz', plan)
            atomic_write(safe_target(production, 'deploy/compose.yml'), plan['compose'].encode())
            cutover.start_apps()
            cutover.health()
            cutover.verify_runtime()
            verify_source(production, plan['effective'])
            manifest = {**plan['manifest'], 'commit': plan['release']['commit'], 'sha256': plan['effective'],
                        'source_sha256': plan['source'], 'deployedAt': datetime.now(timezone.utc).isoformat(),
                        'backup': str(work), 'images': plan['release']['images']}
            atomic_write(safe_target(production, 'deploy/source-manifest.json'), (json.dumps(manifest, indent=2) + '\n').encode())
            if read_json(production / 'deploy/source-manifest.json') != manifest:
                raise DeployError('manifest readback mismatch')
            if digest(production / 'deploy/compose.yml') != hashlib.sha256(plan['compose'].encode()).hexdigest():
                raise DeployError('compose readback mismatch')
            cutover.verify_unchanged()
            report.update(status='deployed', applied=True)
        except BaseException as error:
            # Never serialize arbitrary exception text: it may contain secrets.
            report.update(status='failed', error_type=type(error).__name__)
            if stopped:
                try:
                    cutover.stop_apps()
                    restore_application(production, work / 'application.tar.gz', plan)
                    cutover.start_apps(rollback=True)
                    cutover.health()
                    cutover.verify_runtime(rollback=True)
                    if digest(production / 'deploy/compose.yml') != plan['compose_sha256'] or digest(production / 'deploy/source-manifest.json') != plan['manifest_sha256']:
                        raise DeployError('rollback configuration readback mismatch')
                    cutover.verify_unchanged()
                    report['status'] = 'rolled_back'
                except BaseException as rollback_error:
                    report.update(status='rollback_failed', rollback_error_type=type(rollback_error).__name__)
        write_report(work / 'report.json', report)
        return report


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--artifact', type=Path, required=True)
    parser.add_argument('--production', type=Path, default=Path('/data/projects/scmu-manage'))
    parser.add_argument('--backup-root', type=Path, default=Path('/data/backups/scmu-manage'))
    parser.add_argument('--apply', action='store_true', help='Perform production cutover; requires trusted caller approval')
    args = parser.parse_args(argv)
    try:
        production, artifact = args.production.absolute(), args.artifact.absolute()
        plan = prepare_plan(artifact, production)
        if args.apply:
            def interrupted(signum, frame):
                raise DeployError('deployment interrupted')
            previous = {s: signal.signal(s, interrupted) for s in (signal.SIGTERM, signal.SIGINT)}
            try:
                report = apply_plan(artifact, production, args.backup_root.absolute(), plan)
            finally:
                for sig, handler in previous.items():
                    signal.signal(sig, handler)
        else:
            report = {'schema': 1, 'status': 'planned', 'applied': False, 'commit': plan['release']['commit'],
                      'current_commit': plan['manifest']['commit'], 'source_files': len(plan['source']),
                      'deleted_files': plan['deleted'], 'prisma_unchanged': True,
                      'apply_checks_pending': ['current main', 'Docker images and services', 'backups and isolated restore', 'health and authenticated smoke']}
        print(json.dumps(report, sort_keys=True))
        return 0 if report['status'] in ('planned', 'deployed') else 1
    except Exception as error:
        print(json.dumps({'schema': 1, 'status': 'rejected', 'applied': False, 'error_type': type(error).__name__}))
        return 1


if __name__ == '__main__':
    sys.exit(main())
