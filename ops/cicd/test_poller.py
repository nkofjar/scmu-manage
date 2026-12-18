import hashlib
import importlib.util
import io
import json
import os
import pathlib
import subprocess
import tempfile
import unittest
import urllib.error
import zipfile
from email.message import Message
from unittest.mock import Mock, patch

ROOT = pathlib.Path(__file__).resolve().parents[2]
SHA = 'a' * 40


def load():
    spec = importlib.util.spec_from_file_location('poller', ROOT / 'ops/cicd/poller.py')
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class PollerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir=os.environ.get('TMPDIR'))
        self.addCleanup(self.tmp.cleanup)
        self.root = pathlib.Path(self.tmp.name)
        self.state = self.root / 'state'
        self.token = self.root / 'token'
        self.token.write_text('test-not-a-real-token')
        self.token.chmod(0o600)
        self.cfg = {'state_dir': str(self.state), 'token_file': str(self.token),
                    'production': '/not-production', 'backup_root': '/not-backups',
                    'approval_environment_id': 123}
        self.config = self.root / 'config.json'
        self.config.write_text(json.dumps(self.cfg))
        self.config.chmod(0o600)
        self.m = load()
        self.workflow_run = {'id': 7, 'run_attempt': 1, 'event': 'push', 'head_branch': 'main',
                    'head_sha': SHA, 'conclusion': 'success', 'path': self.m.WORKFLOW,
                    'html_url': 'https://github.com/example/actions/runs/7'}
        self.reviews = [{'state': 'approved', 'user': {'login': 'nkofjar'},
                         'environments': [{'id': 123, 'name': 'production'}]}]
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, 'w') as z:
            z.writestr('release.json', json.dumps({'commit': SHA, 'repository': self.m.REPO}))
            z.writestr('source.tar.gz', b'source')
            z.writestr('images.tar.gz', b'images')
        self.archive = buf.getvalue()
        self.artifact = {'id': 12, 'name': 'scmu-release-' + SHA, 'expired': False,
                         'size_in_bytes': len(self.archive),
                         'digest': 'sha256:' + hashlib.sha256(self.archive).hexdigest()}
        self.calls = []
        self.status_failure = False
        self.download_failure = False
        self.advance = False
        self.branch_reads = 0

    def urlopen(self, req, **kwargs):
        if isinstance(req, str):
            self.assertEqual(req, 'https://blob.example/artifact')
            if self.download_failure:
                self.download_failure = False
                raise OSError('transient download failure')
            return io.BytesIO(self.archive)
        path = req.full_url.split(self.m.REPO + '/', 1)[1]
        payload = json.loads(req.data) if req.data else None
        self.calls.append((path, payload))
        if path == 'branches/main':
            self.branch_reads += 1
            result = {'commit': {'sha': 'b' * 40 if self.advance and self.branch_reads > 1 else SHA}}
        elif path.startswith('actions/workflows/'):
            result = {'total_count': 1, 'workflow_runs': [self.workflow_run]}
        elif path == 'actions/runs/7':
            result = self.workflow_run
        elif path.endswith('/approvals'):
            result = self.reviews
        elif '/artifacts?' in path or path.endswith('/artifacts'):
            result = {'total_count': 1, 'artifacts': [self.artifact]}
        elif path == 'deployments':
            result = {'id': 99}
        elif path == 'deployments/99/statuses/100':
            result = {'id': 100, 'state': self.statuses()[-1]}
        elif path == 'deployments/99/statuses':
            if self.status_failure and payload['state'] in ('success', 'failure', 'error'):
                raise OSError('status API unavailable')
            result = {'id': 100, 'state': payload['state']}
        else:
            raise AssertionError('Unexpected API path: ' + path)
        return io.BytesIO(json.dumps(result).encode())

    def invoke(self, effect=None):
        opener = Mock()
        headers = Message()
        headers['Location'] = 'https://blob.example/artifact'
        redirect = urllib.error.HTTPError('url', 302, 'redirect', headers, io.BytesIO())
        self.addCleanup(redirect.close)
        opener.open.side_effect = redirect
        with patch.object(self.m.urllib.request, 'urlopen', side_effect=self.urlopen), \
             patch.object(self.m.urllib.request, 'build_opener', return_value=opener), \
             patch.object(self.m.subprocess, 'run', side_effect=effect,
                          return_value=subprocess.CompletedProcess([], 0)) as executor, \
             patch('sys.argv', ['poller', '--config', str(self.config), '--apply']):
            try:
                self.m.main()
            except Exception as exc:
                self.error = exc
            else:
                self.error = None
            return executor

    def marker(self):
        return json.loads((self.state / '7.json').read_text())

    def statuses(self):
        return [payload['state'] for path, payload in self.calls if path.endswith('/statuses')]

    def test_rerun_started_during_download_is_rejected_before_deployment(self):
        original = self.urlopen
        def rerun(req, **kwargs):
            if not isinstance(req, str) and req.full_url.endswith('/actions/runs/7'):
                return io.BytesIO(json.dumps({**self.workflow_run, 'run_attempt': 2}).encode())
            return original(req, **kwargs)
        self.urlopen = rerun
        self.assertEqual(self.invoke().call_count, 0)
        self.assertFalse(any(path == 'deployments' for path, _ in self.calls))

    def test_timeout_status_api_failure_is_repaired_without_reexecution(self):
        self.status_failure = True
        self.assertEqual(self.invoke(subprocess.TimeoutExpired('deployer', 3600)).call_count, 1)
        self.assertFalse(self.marker()['status_reported'])
        self.assertEqual(self.marker()['terminal_state'], 'error')
        self.status_failure = False
        self.assertEqual(self.invoke().call_count, 0)
        self.assertTrue(self.marker()['status_reported'])
        self.assertEqual(self.statuses()[-1], 'error')

    def test_pagination_total_mismatch_prevents_deployment(self):
        original = self.urlopen
        def incomplete(req, **kwargs):
            if not isinstance(req, str) and '/artifacts?' in req.full_url:
                return io.BytesIO(json.dumps({'total_count': 2, 'artifacts': []}).encode())
            return original(req, **kwargs)
        self.urlopen = incomplete
        self.assertEqual(self.invoke().call_count, 0)
        self.assertIsInstance(self.error, ValueError)
        self.assertFalse(any(path == 'deployments' for path, _ in self.calls))

    def test_terminal_status_is_read_back_before_acknowledgement(self):
        original = self.urlopen
        def unavailable_readback(req, **kwargs):
            if not isinstance(req, str) and '/statuses/100' in req.full_url:
                raise OSError('readback unavailable')
            return original(req, **kwargs)
        self.urlopen = unavailable_readback
        self.assertEqual(self.invoke().call_count, 1)
        self.assertIsInstance(self.error, OSError)
        self.assertFalse(self.marker()['status_reported'])
        self.urlopen = original
        self.assertEqual(self.invoke().call_count, 0)
        self.assertTrue(self.marker()['status_reported'])

    def test_main_advance_reports_error_without_executor(self):
        self.advance = True
        self.assertEqual(self.invoke().call_count, 0)
        self.assertIsInstance(self.error, ValueError)
        self.assertEqual(self.statuses(), ['in_progress', 'error'])
        self.assertEqual(self.marker()['deployment_id'], 99)
        self.assertTrue(self.marker()['status_reported'])

    def test_executor_exception_reports_error(self):
        self.assertEqual(self.invoke(OSError('could not execute')).call_count, 1)
        self.assertIsInstance(self.error, OSError)
        self.assertEqual(self.statuses(), ['in_progress', 'error'])
        self.assertFalse(self.marker()['success'])

    def test_executor_nonzero_reports_failure(self):
        self.assertEqual(self.invoke(lambda *a, **kw: subprocess.CompletedProcess([], 1)).call_count, 1)
        self.assertIsNone(self.error)
        self.assertEqual(self.statuses(), ['in_progress', 'failure'])
        self.assertFalse(self.marker()['success'])

    def test_interrupted_started_marker_repairs_error_never_reexecutes(self):
        self.state.mkdir()
        (self.state / '7.json').write_text(json.dumps({'deployment_id': 99, 'run_id': 7,
            'commit': SHA, 'success': False, 'state': 'started', 'terminal_state': None,
            'log_url': self.workflow_run['html_url'], 'status_reported': False}))
        self.assertEqual(self.invoke().call_count, 0)
        self.assertIsNone(self.error)
        self.assertEqual(self.statuses(), ['error'])
        self.assertEqual(self.marker()['terminal_state'], 'error')
        self.assertTrue(self.marker()['status_reported'])

    def test_missing_environment_configuration_fails_closed(self):
        self.cfg.pop('approval_environment_id')
        self.config.write_text(json.dumps(self.cfg))
        self.assertEqual(self.invoke().call_count, 0)
        self.assertIsNone(self.error)
        self.assertFalse(any(path == 'deployments' for path, _ in self.calls))

    def test_mixed_source_uses_portable_scratch(self):
        source = (ROOT / 'scripts/test-voyage-packing-mixed-source.mjs').read_text()
        self.assertIn('process.env.SCMU_TEST_SCRATCH || tmpdir()', source)
        self.assertIn('await mkdir(scratch,{recursive:true})', source)
        self.assertNotIn('C:/Users/', source)

    def test_stale_selection_uses_portable_scratch_without_changing_assertions(self):
        source = (ROOT / 'scripts/test-voyage-packing-stale-selection.mjs').read_text()
        self.assertIn('process.env.SCMU_TEST_SCRATCH || tmpdir()', source)
        self.assertIn('await mkdir(scratch,{recursive:true})', source)
        self.assertNotIn('C:/Users/', source)
        self.assertIn("assert.equal(stage(),'SELECT','Old A response must not enter preview in B')", source)

    def test_workflow_preserves_portable_frontend_lifecycle(self):
        workflow = (ROOT / '.github/workflows/scmu-release.yml').read_text()
        self.assertIn('"$HOME/AppData/Local/hermes/cache/scratch"', workflow)
        self.assertIn('echo "LOCALAPPDATA=$RUNNER_TEMP/b" >> "$GITHUB_ENV"', workflow)
        self.assertNotIn('    env:\n      LOCALAPPDATA: ${{ runner.temp }}', workflow)
        self.assertIn('name: Portable frontend pretest', workflow)
        self.assertIn("pkg.scripts.pretest.replace(' ../scripts/test-runtime-only-launcher.mjs', '')", workflow)
        self.assertIn('npm --prefix frontend run posttest --ignore-scripts', workflow)
        self.assertLess(workflow.index('name: Portable frontend pretest'), workflow.index('name: Frontend main suite'))
        self.assertLess(workflow.index('name: Frontend main suite'), workflow.index('npm --prefix frontend run posttest --ignore-scripts'))
        self.assertIn('run: node --test scripts/test-runtime-only-launcher.mjs', workflow)

    def test_main_paginates_runs_and_artifacts_with_head_sha_filter(self):
        original = self.urlopen
        def paged(req, **kwargs):
            if not isinstance(req, str):
                from urllib.parse import parse_qs, urlparse
                parsed = urlparse(req.full_url)
                query = parse_qs(parsed.query)
                if '/workflows/' in parsed.path or '/artifacts' in parsed.path:
                    self.assertEqual(query.get('per_page'), ['100'])
                    page = int(query.get('page', ['0'])[0])
                    self.assertIn(page, (1, 2))
                    if '/workflows/' in parsed.path:
                        self.assertEqual(query.get('head_sha'), [SHA])
                        self.calls.append((parsed.path + '?' + parsed.query, None))
                        items = ([{**self.workflow_run, 'id': n + 100, 'head_sha': 'b' * 40} for n in range(100)]
                                 if page == 1 else [self.workflow_run])
                        result = {'total_count': 101, 'workflow_runs': items}
                    else:
                        items = ([{**self.artifact, 'id': n + 100, 'name': 'unrelated-' + str(n)} for n in range(100)]
                                 if page == 1 else [self.artifact])
                        result = {'total_count': 101, 'artifacts': items}
                    return io.BytesIO(json.dumps(result).encode())
            return original(req, **kwargs)
        self.urlopen = paged
        self.assertEqual(self.invoke().call_count, 1)
        self.assertIsNone(self.error)
        self.assertTrue(self.marker()['success'])

    def test_main_fails_closed_for_unbound_or_rejected_approval(self):
        cases = [({'run_attempt': 2}, self.reviews),
                 ({'run_attempt': None}, self.reviews),
                 ({}, [{**self.reviews[0], 'user': {'login': 'someone-else'}}]),
                 ({}, [{**self.reviews[0], 'environments': [{'id': 999, 'name': 'production'}]}]),
                 ({}, [{'state': 'rejected', 'user': {'login': 'nkofjar'},
                        'environments': [{'id': 123, 'name': 'production'}]}, *self.reviews]),
                 ({}, []),
                 ({'event': 'pull_request'}, self.reviews),
                 ({'path': 'evil.yml'}, self.reviews),
                 ({'head_sha': 'b' * 40}, self.reviews)]
        original = self.workflow_run.copy()
        for updates, reviews in cases:
            with self.subTest(updates=updates, reviews=reviews):
                import shutil
                shutil.rmtree(self.state, ignore_errors=True)
                self.workflow_run = {**original, **updates}
                self.reviews = reviews
                self.calls.clear()
                self.assertEqual(self.invoke().call_count, 0)
                self.assertIsNone(self.error)
                self.assertFalse(any(path == 'deployments' for path, _ in self.calls))

    def test_download_failure_can_retry_without_poisoned_directory(self):
        self.download_failure = True
        self.assertEqual(self.invoke().call_count, 0)
        self.assertIsInstance(self.error, OSError)
        self.assertFalse((self.state / 'run-7').exists())
        self.assertFalse(list(self.state.glob('.run-7-*')))
        self.assertEqual(self.invoke().call_count, 1)
        self.assertIsNone(self.error)
        self.assertTrue(self.marker()['success'])

    def test_status_retry_repairs_old_commit_without_recutover(self):
        self.status_failure = True
        self.assertEqual(self.invoke().call_count, 1)
        self.assertIsInstance(self.error, OSError)
        self.assertFalse(self.marker()['status_reported'])
        self.assertEqual(self.marker()['terminal_state'], 'success')
        self.status_failure = False
        self.advance = True
        self.calls.clear()
        self.assertEqual(self.invoke().call_count, 0)
        self.assertIsNone(self.error)
        self.assertEqual(self.statuses(), ['success'])
        self.assertTrue(self.marker()['status_reported'])
        self.assertFalse(any(path == 'deployments' for path, _ in self.calls))

    def test_timeout_records_terminal_error_with_deployment_id(self):
        executor = self.invoke(subprocess.TimeoutExpired('deployer', 3600))
        self.assertEqual(executor.call_count, 1)
        marker = self.marker()
        self.assertEqual(marker.get('deployment_id'), 99)
        self.assertEqual(marker.get('terminal_state'), 'error')
        self.assertTrue(marker.get('status_reported'))
        self.assertEqual(self.statuses(), ['in_progress', 'error'])
        self.assertIsInstance(self.error, subprocess.TimeoutExpired)
        self.assertEqual(self.invoke().call_count, 0)


if __name__ == '__main__':
    unittest.main()
