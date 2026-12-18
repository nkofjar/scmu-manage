"""Outbound-only GitHub approval consumer. Never executes artifact-provided scripts."""
import argparse, datetime, fcntl, hashlib, json, os, pathlib, re, subprocess, sys, tempfile, shutil, urllib.error, urllib.request, zipfile
REPO = 'nkofjar/scmu-manage'
WORKFLOW = '.github/workflows/scmu-release.yml'
def eligible(run, reviews, main_sha, environment_id):
    # Approval history has no attempt binding or guaranteed ordering. Never accept reruns.
    approvals = [r for r in reviews if r.get('state') == 'approved'
                 and r.get('user', {}).get('login') == 'nkofjar'
                 and any(e.get('id') == environment_id and e.get('name') == 'production'
                         for e in r.get('environments', []))]
    return (type(environment_id) is int and environment_id > 0
            and type(run.get('run_attempt')) is int and run['run_attempt'] == 1
            and run.get('event') in ('push', 'workflow_dispatch') and run.get('head_branch') == 'main'
            and run.get('path') == WORKFLOW and run.get('head_sha') == main_sha
            and bool(re.fullmatch('[0-9a-f]{40}', main_sha)) and run.get('conclusion') == 'success'
            and bool(approvals) and not any(r.get('state') == 'rejected' for r in reviews))

def save_marker(path, record):
    temporary = path.with_suffix('.tmp')
    with temporary.open('w') as output:
        json.dump(record, output)
        output.flush(); os.fsync(output.fileno())
    os.replace(temporary, path)
    fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
    try: os.fsync(fd)
    finally: os.close(fd)


def finish(marker, record, request):
    record.update(state='completed', status_reported=False,
                  completed_at=datetime.datetime.now(datetime.timezone.utc).isoformat())
    save_marker(marker, record)
    status_path = 'deployments/' + str(record['deployment_id']) + '/statuses'
    posted = request(status_path,
            {'state':record['terminal_state'], 'environment':'production',
             'environment_url':'https://app.scmulogistics.co.id', 'log_url':record['log_url'],
             'auto_inactive':record['success'],
             'description':'Server health checks passed' if record['success'] else 'Deployment failed or interrupted; see private server log'})
    confirmed = request(status_path + '/' + str(int(posted['id'])))
    if confirmed.get('state') != record['terminal_state']:
        raise ValueError('Terminal deployment status readback mismatch')
    record['status_reported'] = True
    save_marker(marker, record)


def all_pages(request, path, key):
    items = []
    total = None
    page = 1
    separator = '&' if '?' in path else '?'
    while total is None or len(items) < total:
        result = request(path + separator + 'per_page=100&page=' + str(page))
        declared = result.get('total_count')
        if type(declared) is not int or declared < 0: raise ValueError('Missing pagination total')
        if total is None: total = declared
        if declared != total: raise ValueError('Pagination total changed; retry next poll')
        batch = result[key]
        if not isinstance(batch, list) or (not batch and len(items) < total):
            raise ValueError('Incomplete pagination')
        items.extend(batch)
        page += 1
    if len(items) != total or len({i['id'] for i in items}) != total:
        raise ValueError('Pagination count mismatch')
    return items


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument('--config', required=True)
    parser.add_argument('--apply', action='store_true', help='Otherwise only report eligible release')
    args = parser.parse_args()
    cfg_path = pathlib.Path(args.config).resolve()
    if cfg_path.stat().st_mode & 0o077:
        raise ValueError('Configuration must be private (0600)')
    cfg = json.loads(cfg_path.read_text())
    state = pathlib.Path(cfg['state_dir']).resolve(); state.mkdir(mode=0o700, parents=True, exist_ok=True)
    lock = (state / 'poll.lock').open('a')
    try:
        try: fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError: return
        token_path = pathlib.Path(cfg['token_file'])
        if token_path.stat().st_mode & 0o077: raise ValueError('Token file must be private')
        token = token_path.read_text().strip()
        def request(path, payload=None):
            body = None if payload is None else json.dumps(payload).encode()
            req = urllib.request.Request('https://api.github.com/repos/' + REPO + '/' + path, data=body,
                headers={'Authorization': 'Bearer ' + token, 'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'scmu-release-poller'})
            with urllib.request.urlopen(req, timeout=60) as response: return json.load(response)
        # Repair terminal reporting independently of current branch/run discovery.
        if args.apply:
            for marker in sorted(state.glob('*.json')):
                record = json.loads(marker.read_text())
                if record.get('status_reported') or not record.get('deployment_id'): continue
                if not record.get('terminal_state'):
                    record.update(terminal_state='error', success=False)
                finish(marker, record, request)
        sha = request('branches/main')['commit']['sha']
        runs = all_pages(request, 'actions/workflows/scmu-release.yml/runs?branch=main&status=success&head_sha=' + sha, 'workflow_runs')
        for run in runs:
            if run['head_sha'] != sha: continue
            run_id = int(run['id']); marker = state / (str(run_id) + '.json')
            if marker.exists(): continue  # Failures require explicit operator retry; no repeated cutovers.
            reviews = request('actions/runs/' + str(run_id) + '/approvals')
            if not eligible(run, reviews, sha, cfg.get('approval_environment_id')): continue
            print(json.dumps({'eligible_run': run_id, 'commit': sha, 'apply': args.apply}), flush=True)
            if not args.apply: return
            artifacts = all_pages(request, 'actions/runs/' + str(run_id) + '/artifacts', 'artifacts')
            expected = 'scmu-release-' + sha
            matches = [a for a in artifacts if a['name'] == expected and not a.get('expired')]
            if len(matches) != 1: raise ValueError('Expected exactly one immutable release artifact')
            artifact = matches[0]
            if artifact['size_in_bytes'] > 4 * 1024**3: raise ValueError('Artifact too large')
            final_directory = state / ('run-' + str(run_id))
            with tempfile.TemporaryDirectory(prefix='.run-' + str(run_id) + '-', dir=state) as staging:
                directory = pathlib.Path(staging)
                archive = directory / 'artifact.zip'
                # GitHub redirects artifact downloads to signed blob storage. Do not forward credentials there.
                class NoRedirect(urllib.request.HTTPRedirectHandler):
                    def redirect_request(self, req, fp, code, msg, headers, newurl): return None
                req = urllib.request.Request('https://api.github.com/repos/' + REPO + '/actions/artifacts/' + str(int(artifact['id'])) + '/zip', headers={'Authorization': 'Bearer ' + token, 'User-Agent':'scmu-release-poller'})
                try:
                    urllib.request.build_opener(NoRedirect).open(req, timeout=60)
                    raise ValueError('Expected artifact download redirect')
                except urllib.error.HTTPError as error:
                    try:
                        if error.code != 302: raise
                        download = error.headers['Location']
                    finally:
                        error.close()
                if not download.startswith('https://'): raise ValueError('Insecure download')
                digest = hashlib.sha256(); size = 0
                with urllib.request.urlopen(download, timeout=120) as response, archive.open('wb') as output:
                    while chunk := response.read(1024**2):
                        size += len(chunk)
                        if size > 4 * 1024**3: raise ValueError('Download too large')
                        digest.update(chunk); output.write(chunk)
                if artifact.get('digest') != 'sha256:' + digest.hexdigest(): raise ValueError('GitHub artifact digest mismatch')
                with zipfile.ZipFile(archive) as zipped:
                    names = zipped.namelist()
                    if len(names) != 3 or set(names) != {'release.json', 'source.tar.gz', 'images.tar.gz'}: raise ValueError('Unexpected artifact entries')
                    if sum(i.file_size for i in zipped.infolist()) > 5 * 1024**3: raise ValueError('Expanded artifact too large')
                    for name in names:
                        with zipped.open(name) as source, (directory / name).open('wb') as output:
                            shutil.copyfileobj(source, output)
                manifest = json.loads((directory / 'release.json').read_text())
                if manifest['commit'] != sha or manifest['repository'] != REPO: raise ValueError('Artifact provenance mismatch')
                # Only a completely validated artifact becomes visible to the executor.
                if final_directory.exists(): shutil.rmtree(final_directory)
                os.replace(directory, final_directory)
            directory = final_directory
            # List results can become stale during a long download: reject a newly-started rerun.
            run = request('actions/runs/' + str(run_id))
            reviews = request('actions/runs/' + str(run_id) + '/approvals')
            if not eligible(run, reviews, sha, cfg.get('approval_environment_id')):
                raise ValueError('Approval or attempt changed during download')
            deployment = request('deployments', {'ref': sha, 'task':'deploy', 'auto_merge':False, 'required_contexts':[], 'environment':'production', 'description':'Approved SCMU server deployment', 'production_environment':True})
            record = {'run_id':run_id, 'commit':sha, 'deployment_id':deployment['id'],
                      'log_url':run['html_url'], 'success':False, 'state':'started',
                      'terminal_state':None, 'status_reported':False}
            save_marker(marker, record)
            status_path = 'deployments/' + str(record['deployment_id']) + '/statuses'
            try:
                request(status_path, {'state':'in_progress', 'environment':'production', 'log_url':run['html_url'], 'auto_inactive':False})
                # Executor checks main again before stopping services.
                if request('branches/main')['commit']['sha'] != sha: raise ValueError('Main advanced')
                command = [cfg.get('python', sys.executable), str(pathlib.Path(__file__).with_name('deployer.py')), '--artifact', str(directory), '--production', cfg['production'], '--backup-root', cfg['backup_root'], '--apply']
                with (directory / 'deploy.log').open('w') as output:
                    result = subprocess.run(command, stdout=output, stderr=subprocess.STDOUT, timeout=3600)
                record['success'] = result.returncode == 0
                record['terminal_state'] = 'success' if record['success'] else 'failure'
            except Exception:
                record['terminal_state'] = 'error'
                finish(marker, record, request)
                raise
            finish(marker, record, request)
            print(marker.read_text(), flush=True)
            return
    finally:
        lock.close()
if __name__ == '__main__':
    try: main()
    except Exception as exc:
        print('SCMU release poller failed: ' + type(exc).__name__, file=sys.stderr)
        sys.exit(1)
