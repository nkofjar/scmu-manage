"""Build release artifacts from the exact clean checked-out main commit."""
import argparse,hashlib,json,pathlib,subprocess
ROOT=pathlib.Path(__file__).resolve().parents[2]
def run(*args,**kw):return subprocess.check_output(list(args),cwd=ROOT,**kw)
def main():
 p=argparse.ArgumentParser();p.add_argument('--output',required=True);a=p.parse_args()
 sha=run('git','rev-parse','HEAD',text=True).strip()
 if run('git','status','--porcelain',text=True).strip():raise ValueError('Release checkout must be clean')
 out=pathlib.Path(a.output).resolve();out.mkdir(parents=True,exist_ok=True)
 tags={s:'scmu-ci-'+s+':'+sha for s in ['backend','frontend']}
 for service,tag in tags.items():
  subprocess.run(['docker','build','--pull','--label','org.opencontainers.image.revision='+sha,'-f','ops/cicd/Dockerfile.'+service,'-t',tag,'.'],cwd=ROOT,check=True)
 run('git','archive','--format=tar.gz','--output='+str(out/'source.tar.gz'),sha)
 with (out/'images.tar.gz').open('wb') as output:
  producer=subprocess.Popen(['docker','save',*tags.values()],stdout=subprocess.PIPE,cwd=ROOT)
  assert producer.stdout is not None
  result=subprocess.run(['gzip','-1'],stdin=producer.stdout,stdout=output);producer.stdout.close()
  if producer.wait()!=0 or result.returncode!=0:raise RuntimeError('Image archive failed')
 def digest(path):
  h=hashlib.sha256()
  with path.open('rb') as f:
   while chunk:=f.read(1024**2):h.update(chunk)
  return h.hexdigest()
 images={s:{'tag':tag,'id':run('docker','image','inspect','--format','{{.Id}}',tag,text=True).strip()} for s,tag in tags.items()}
 (out/'release.json').write_text(json.dumps({'schema':1,'repository':'nkofjar/scmu-manage','commit':sha,'images':images,'source_sha256':digest(out/'source.tar.gz'),'images_sha256':digest(out/'images.tar.gz')},indent=2)+'\n')
 print('Packaged verified source and images:',sha)
if __name__=='__main__':main()
