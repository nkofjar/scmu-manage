import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const launcher = fileURLToPath(new URL('./start-demo.ps1', import.meta.url));
function powershell(body) {
  const setup = `
$ErrorActionPreference = 'Stop'
$tokens = $null; $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile('${launcher.replaceAll("'", "''")}', [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw 'Launcher has PowerShell parse errors.' }
`;
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(setup + body, 'utf16le').toString('base64')], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.error?.message || 'PowerShell test failed');
  return result.stdout.trim();
}

const loadFunctions = `
$ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $false) | ForEach-Object { . ([scriptblock]::Create($_.Extent.Text)) }
$projectRoot = 'C:\\fixture'; $demoRoot = 'C:\\fixture\\.demo'; $databaseRoot = 'C:\\fixture\\.demo\\postgres'
$DatabasePort = 55432; $ApiPort = 5000; $FrontendPort = 5173
`;

test('runtime prereqs fail closed before directories, secret changes or environment configuration', () => {
  assert.equal(powershell(loadFunctions + `
if (!(Get-Command Assert-RuntimePrerequisites -ErrorAction SilentlyContinue)) { throw 'Missing runtime preflight.' }
function Test-Path { return $false }
function New-Item { throw 'MUTATION attempted.' }
function Get-Content { throw 'READ attempted after missing prerequisite.' }
try { Assert-RuntimePrerequisites; throw 'Missing prerequisites accepted.' } catch {
  if ($_.Exception.Message -notlike 'RuntimeOnly prerequisite missing:*') { throw }
}
$statements = $ast.EndBlock.Statements
$preflight = $statements | Where-Object { $_ -is [System.Management.Automation.Language.IfStatementAst] -and $_.Clauses[0].Item1.Extent.Text -eq '$RuntimeOnly' } | Select-Object -First 1
if (!$preflight -or $preflight.Clauses[0].Item2.Extent.Text -notmatch 'Assert-RuntimePrerequisites') { throw 'Preflight not wired before configuration.' }
$firstWrite = $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.CommandAst] -and $n.GetCommandName() -eq 'New-Item' }, $false) | Select-Object -First 1
if ($firstWrite.Extent.StartOffset -lt $preflight.Extent.StartOffset) { throw 'Directory creation precedes preflight.' }
'PASS'
`), 'PASS');
});

test('runtime launches current backend and Vite source without provisioning; refuses foreign listeners before any stop', () => {
  assert.equal(powershell(loadFunctions + `
if (!(Get-Command Invoke-RuntimeOnlyServices -ErrorAction SilentlyContinue)) { throw 'Missing runtime service launcher.' }
$script:starts = @(); $script:stops = @(); $script:foreign = $false
function Get-Command { [pscustomobject]@{ Source = 'C:\\node.exe' } }
function Test-Path { return $false }
function Get-NetTCPConnection { param($State, $LocalPort) if ($script:foreign) { [pscustomobject]@{ OwningProcess = 123 } } }
function Stop-Process { throw 'Foreign process stopped.' }
function Start-Process {
  param($FilePath, $ArgumentList, $WorkingDirectory, $WindowStyle, [switch]$PassThru, $RedirectStandardOutput, $RedirectStandardError)
  $script:starts += [pscustomobject]@{ Args = $ArgumentList; Directory = $WorkingDirectory }
  [pscustomobject]@{ Id = (100 + $script:starts.Count); StartTime = [datetime]'2026-01-01' }
}
function Set-Content { }
function Wait-Http { }
function Invoke-Checked { throw 'Provisioning invoked.' }
function New-Item { throw 'Directory creation invoked.' }
Invoke-RuntimeOnlyServices
if ($script:starts.Count -ne 2) { throw 'Expected both services.' }
if ($script:starts[0].Args -notlike '*backend*server.js*' -or $script:starts[1].Args -notlike '*vite*--strictPort*' -or $script:starts[1].Args -like '*preview*') { throw 'Must launch current source, not stale dist.' }
$script:starts = @(); $script:foreign = $true
try { Invoke-RuntimeOnlyServices; throw 'Foreign listener accepted.' } catch {
  if ($_.Exception.Message -notlike 'RuntimeOnly refuses*') { throw }
}
if ($script:starts.Count) { throw 'Started before full listener preflight.' }
'PASS'
`), 'PASS');
});

test('runtime rejects alternate DB port and each missing dependency without probing the cluster', () => {
  assert.equal(powershell(loadFunctions + `
function New-Item { throw 'Mutation forbidden.' }
function Get-Content { throw 'Cluster probe forbidden before prerequisites.' }
function Get-Command { [pscustomobject]@{ Source = 'C:\\node.exe' } }
$PostgresBin = 'C:\\fixture\\pg'
$script:missing = ''
function Test-Path { param($LiteralPath) return $LiteralPath -ne $script:missing }
$DatabasePort = 5432
try { Assert-RuntimePrerequisites; throw 'Wrong port accepted.' } catch {
  if ($_.Exception.Message -notlike 'RuntimeOnly requires*55432*') { throw }
}
$DatabasePort = 55432
foreach ($relative in @('.demo/postgres/PG_VERSION', '.demo/postgres/postmaster.pid', '.demo/jwt-secret', 'backend/server.js', 'backend/node_modules/@prisma/client/package.json', 'backend/node_modules/.prisma/client/index.js', 'backend/uploads/pods', 'frontend/node_modules/vite/bin/vite.js')) {
  $script:missing = Join-Path $projectRoot $relative
  try { Assert-RuntimePrerequisites; throw 'Missing dependency accepted.' } catch {
    if ($_.Exception.Message -notlike 'RuntimeOnly prerequisite missing:*') { throw }
  }
}
'PASS'
`), 'PASS');
});

test('runtime only restarts tracked nodes with matching start time, executable and absolute project script', () => {
  assert.equal(powershell(loadFunctions + `
$script:starts = 0; $script:stops = 0; $script:bad = ''
function Get-Command { [pscustomobject]@{ Source = 'C:\\node.exe' } }
function Test-Path { return $true }
function Get-Content { '{"backend":{"Id":71,"StartTime":"2026-01-01T00:00:00Z"},"frontend":{"Id":72,"StartTime":"2026-01-01T00:00:00Z"}}' }
function Get-Process {
  param($Id)
  $p = [pscustomobject]@{ Id = $Id; StartTime = [datetime]::SpecifyKind([datetime]'2026-01-01', [DateTimeKind]::Utc); ProcessName = 'node' }
  if ($script:bad -eq 'start') { $p.StartTime = $p.StartTime.AddSeconds(1) }
  if ($script:bad -eq 'name') { $p.ProcessName = 'other' }
  $p | Add-Member -MemberType ScriptMethod -Name WaitForExit -Value { param($timeout) return $true } -PassThru
}
function Get-CimInstance {
  param($ClassName, $Filter)
  $entry = if ($Filter -like '*71') { Join-Path $projectRoot 'backend/server.js' } else { Join-Path $projectRoot 'frontend/node_modules/vite/bin/vite.js' }
  if ($script:bad -eq 'script') { $entry = 'C:\\unrelated\\server.js' }
  [pscustomobject]@{ ExecutablePath = $(if ($script:bad -eq 'exe') { 'C:\\other.exe' } else { 'C:\\node.exe' }); CommandLine = '"C:\\node.exe" "' + $entry + '"' }
}
function Get-NetTCPConnection { param($State, $LocalPort) if ($script:starts -eq 0) { [pscustomobject]@{ OwningProcess = $(if ($LocalPort -eq 5000) { 71 } else { 72 }) } } }
function Stop-Process { $script:stops++ }
function Start-Process { $script:starts++; [pscustomobject]@{ Id = (200 + $script:starts); StartTime = [datetime]'2026-01-01' } }
function Set-Content { }
function Wait-Http { }
foreach ($bad in @('start', 'name', 'script', 'exe')) {
  $script:bad = $bad
  try { Invoke-RuntimeOnlyServices; throw 'Unverified process accepted.' } catch {
    if ($_.Exception.Message -notlike 'RuntimeOnly refuses*') { throw }
  }
  if ($script:starts -or $script:stops) { throw 'Mutation before full ownership verification.' }
}
$script:bad = ''
# Once verified nodes stop, no old listener should remain.
function Get-NetTCPConnection { param($State, $LocalPort) if ($script:stops -eq 0) { [pscustomobject]@{ OwningProcess = $(if ($LocalPort -eq 5000) { 71 } else { 72 }) } } }
Invoke-RuntimeOnlyServices
if ($script:stops -ne 2 -or $script:starts -ne 2) { throw 'Verified nodes not restarted.' }
'PASS'
`), 'PASS');
});

test('runtime refuses blank existing JWT secret without rotating it', () => {
  assert.equal(powershell(loadFunctions + `
function Test-Path { return $true }
function Get-Command { [pscustomobject]@{ Source = 'C:\\node.exe' } }
$PostgresBin = 'C:\\fixture\\pg'
function Get-Item { [pscustomobject]@{ Length = 0 } }
function Get-Content { throw 'Cluster must not be probed with an empty secret.' }
try { Assert-RuntimePrerequisites; throw 'Blank secret accepted.' } catch {
  if ($_.Exception.Message -notlike 'RuntimeOnly prerequisite missing:*') { throw }
}
# Verify rotation is guarded before random generation, and environment cleanup still encloses the early return.
$secretGuard = $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.IfStatementAst] -and $n.Extent.Text -like 'if (!(Test-Path $secretFile))*' }, $false) | Select-Object -First 1
if (!$secretGuard -or $secretGuard.Clauses[0].Item2.Statements[0].Extent.Text -notlike 'if ($RuntimeOnly)*throw*') { throw 'Secret creation lacks fail-closed runtime guard.' }
$outer = $ast.EndBlock.Statements | Where-Object { $_ -is [System.Management.Automation.Language.TryStatementAst] } | Select-Object -Last 1
if (!$outer.Finally -or $outer.Finally.Extent.Text -notmatch 'SetEnvironmentVariable') { throw 'Runtime does not restore the caller environment.' }
'PASS'
`), 'PASS');
});

test('runtime rejects stale/wrong-cluster metadata before any native database command', () => {
  assert.equal(powershell(loadFunctions + `
function Test-Path { return $true }
function Get-Item { [pscustomobject]@{ Length = 64 } }
function Get-Command { [pscustomobject]@{ Source = 'C:\\node.exe' } }
$PostgresBin = 'C:\\nonexistent-fixture-bin'
$script:cluster = @()
function Get-Content { $script:cluster }
foreach ($invalid in @('short', 'pid', 'directory', 'port', 'address')) {
  $script:cluster = @('123', $databaseRoot, '1700000000', '55432', '', '127.0.0.1')
  switch ($invalid) {
    'short' { $script:cluster = @('123') }
    'pid' { $script:cluster[0] = 'bad' }
    'directory' { $script:cluster[1] = 'C:\\wrong-cluster' }
    'port' { $script:cluster[3] = '5432' }
    'address' { $script:cluster[5] = '*' }
  }
  try { Assert-RuntimePrerequisites; throw 'Wrong cluster accepted.' } catch {
    if ($_.Exception.Message -notlike 'RuntimeOnly requires the existing loopback demo cluster*') { throw }
  }
}
'PASS'
`), 'PASS');
});

test('runtime requires an already-running matching loopback database and never starts it', () => {
  assert.equal(powershell(loadFunctions + `
# Replace ONLY the native status boundary in the extracted real function. No database binaries execute.
$fn = $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Assert-RuntimePrerequisites' }, $false)[0]
$native = @($fn.Body.FindAll({ param($n) $n -is [System.Management.Automation.Language.CommandAst] -and $n.InvocationOperator -eq 'Ampersand' }, $true))
if ($native.Count -ne 1 -or $native[0].Extent.Text -notlike '*pg_ctl.exe*status*') { throw 'Runtime preflight must only inspect cluster status.' }
. ([scriptblock]::Create($fn.Extent.Text.Replace($native[0].Extent.Text, '$global:LASTEXITCODE = $script:status')))
function Test-Path { return $true }
function Get-Item { [pscustomobject]@{ Length = 64 } }
function Get-Command { [pscustomobject]@{ Source = 'C:\\node.exe' } }
function Get-Content { @('123', $databaseRoot, '1700000000', '55432', '', '127.0.0.1') }
$PostgresBin = 'C:\\fixture\\pg'; $script:status = 3
function Get-NetTCPConnection { [pscustomobject]@{ OwningProcess = $script:owner; LocalAddress = $script:address } }
try { Assert-RuntimePrerequisites; throw 'Stopped cluster accepted.' } catch {
  if ($_.Exception.Message -notlike 'RuntimeOnly requires the existing demo cluster to be running*') { throw }
}
$script:status = 0; $script:owner = 999; $script:address = '127.0.0.1'
try { Assert-RuntimePrerequisites; throw 'Foreign database listener accepted.' } catch {
  if ($_.Exception.Message -notlike 'RuntimeOnly cannot verify*') { throw }
}
$script:owner = 123; $script:address = '0.0.0.0'
try { Assert-RuntimePrerequisites; throw 'Public database listener accepted.' } catch {
  if ($_.Exception.Message -notlike 'RuntimeOnly cannot verify*') { throw }
}
$script:address = '127.0.0.1'
Assert-RuntimePrerequisites
'PASS'
`), 'PASS');
});

test('PowerShell parses; explicit runtime branch returns before provisioning', () => {
  assert.equal(powershell(`
if ('RuntimeOnly' -notin $ast.ParamBlock.Parameters.Name.VariablePath.UserPath) { throw 'Missing explicit RuntimeOnly switch.' }
$try = $ast.EndBlock.Statements | Where-Object { $_ -is [System.Management.Automation.Language.TryStatementAst] } | Select-Object -Last 1
$branch = $try.Body.Statements[0]
if ($branch -isnot [System.Management.Automation.Language.IfStatementAst] -or $branch.Clauses[0].Item1.Extent.Text -ne '$RuntimeOnly') { throw 'Runtime must branch before any provisioning.' }
function Invoke-RuntimeOnlyServices { $script:started = $true }
function Write-Host { }
$RuntimeOnly = $true
& ([scriptblock]::Create($branch.Extent.Text + "\nthrow 'Provisioning reached.'"))
if (!$script:started) { throw 'Runtime branch did not start services.' }
$script:started = $false; $RuntimeOnly = $false
& ([scriptblock]::Create($branch.Extent.Text + "\n" + '$script:normalReached = $true'))
if ($script:started -or !$script:normalReached) { throw 'Normal provisioning no longer falls through.' }
'PASS'
`), 'PASS');
});
