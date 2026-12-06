param(
    [string]$PostgresBin = '',
    [int]$DatabasePort = 55432,
    [int]$ApiPort = 5000,
    [int]$FrontendPort = 5173,
    [switch]$SkipSeed,
    [switch]$RuntimeOnly
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$demoRoot = Join-Path $projectRoot '.demo'
$databaseRoot = Join-Path $demoRoot 'postgres'
# RuntimeOnly is fail-closed: no provisioning, cluster startup or secret rotation.
function Assert-RuntimePrerequisites {
    if ($DatabasePort -ne 55432) { throw 'RuntimeOnly requires the existing demo database port 55432.' }
    foreach ($required in @(
        (Join-Path $databaseRoot 'PG_VERSION'),
        (Join-Path $databaseRoot 'postmaster.pid'),
        (Join-Path $demoRoot 'jwt-secret'),
        (Join-Path $projectRoot 'backend/server.js'),
        (Join-Path $projectRoot 'backend/node_modules/@prisma/client/package.json'),
        (Join-Path $projectRoot 'backend/node_modules/.prisma/client/index.js'),
        (Join-Path $projectRoot 'backend/uploads/pods'),
        (Join-Path $projectRoot 'frontend/node_modules/vite/bin/vite.js')
    )) {
        if (!(Test-Path -LiteralPath $required)) { throw 'RuntimeOnly prerequisite missing: provision this demo separately first.' }
    }
    if (!$PostgresBin -or !(Test-Path -LiteralPath (Join-Path $PostgresBin 'pg_ctl.exe'))) {
        throw 'RuntimeOnly prerequisite missing: supply the existing PostgreSQL bin directory.'
    }
    if (!(Get-Command node.exe -ErrorAction SilentlyContinue)) { throw 'RuntimeOnly prerequisite missing: node.exe.' }
    if ((Get-Item -LiteralPath (Join-Path $demoRoot 'jwt-secret')).Length -lt 1) {
        throw 'RuntimeOnly prerequisite missing: nonempty existing JWT secret.'
    }
    $cluster = @(Get-Content -LiteralPath (Join-Path $databaseRoot 'postmaster.pid'))
    if ($cluster.Count -lt 6 -or $cluster[0] -notmatch '^\d+$' -or
        [IO.Path]::GetFullPath($cluster[1]).TrimEnd('\', '/') -ne [IO.Path]::GetFullPath($databaseRoot).TrimEnd('\', '/') -or
        $cluster[3] -ne '55432' -or $cluster[5] -ne '127.0.0.1') {
        throw 'RuntimeOnly requires the existing loopback demo cluster on port 55432.'
    }
    & (Join-Path $PostgresBin 'pg_ctl.exe') -D $databaseRoot status *> $null
    if ($LASTEXITCODE -ne 0) { throw 'RuntimeOnly requires the existing demo cluster to be running; it will not start it.' }
    $databaseListeners = @(Get-NetTCPConnection -State Listen -LocalPort 55432 -ErrorAction SilentlyContinue)
    if (!$databaseListeners.Count -or @($databaseListeners | Where-Object { $_.OwningProcess -ne [int]$cluster[0] -or $_.LocalAddress -ne '127.0.0.1' }).Count) {
        throw 'RuntimeOnly cannot verify the existing demo database listener.'
    }
}

if (!$PostgresBin) {
    $pgCommand = Get-Command pg_ctl.exe -ErrorAction SilentlyContinue
    if ($pgCommand) { $PostgresBin = Split-Path -Parent $pgCommand.Source }
}
if ($RuntimeOnly) { Assert-RuntimePrerequisites }
if (!$RuntimeOnly) { New-Item -ItemType Directory -Path $demoRoot -Force | Out-Null }
if (!$RuntimeOnly -and (!$PostgresBin -or !(Test-Path (Join-Path $PostgresBin 'initdb.exe')))) {
    throw 'PostgreSQL binaries not found. Supply -PostgresBin with the PostgreSQL bin directory.'
}

function Invoke-RuntimeOnlyServices {
    $nodePath = (Get-Command node.exe).Source
    $processFile = Join-Path $demoRoot 'processes.json'
    $previous = if (Test-Path -LiteralPath $processFile) { Get-Content -LiteralPath $processFile -Raw | ConvertFrom-Json }
    $services = @(
        @{ Name = 'backend'; Port = $ApiPort; Directory = 'backend'; Script = (Join-Path $projectRoot 'backend/server.js'); Extra = ''; Url = "http://127.0.0.1:$ApiPort/health" },
        @{ Name = 'frontend'; Port = $FrontendPort; Directory = 'frontend'; Script = (Join-Path $projectRoot 'frontend/node_modules/vite/bin/vite.js'); Extra = " --host 127.0.0.1 --port $FrontendPort --strictPort"; Url = "http://127.0.0.1:$FrontendPort" }
    )
    # Validate EVERY owner before stopping anything. Never kill by port alone.
    foreach ($service in $services) {
        $owned = if ($previous) { $previous.($service.Name) }
        $listeners = @(Get-NetTCPConnection -State Listen -LocalPort $service.Port -ErrorAction SilentlyContinue)
        $existing = if ($owned) { Get-Process -Id $owned.Id -ErrorAction SilentlyContinue }
        if ($existing) {
            $native = Get-CimInstance Win32_Process -Filter "ProcessId = $($existing.Id)"
            $expectedScript = [regex]::Escape($service.Script)
            if ($existing.ProcessName -ne 'node' -or
                $existing.StartTime.ToUniversalTime().ToString('o') -ne ([datetimeoffset]$owned.StartTime).UtcDateTime.ToString('o') -or
                !$native -or $native.ExecutablePath -ne $nodePath -or
                $native.CommandLine -notmatch ('(?i)(?:^|\s)"' + $expectedScript + '"(?:\s|$)')) {
                throw 'RuntimeOnly refuses an unverified tracked process; stop your own service separately.'
            }
        }
        if (@($listeners | Where-Object { !$existing -or $_.OwningProcess -ne $existing.Id }).Count) {
            throw 'RuntimeOnly refuses a port owned by an unverified process; stop your own service separately.'
        }
        $service.Existing = $existing
    }
    foreach ($service in $services) {
        if ($service.Existing) {
            Stop-Process -Id $service.Existing.Id
            if (!$service.Existing.WaitForExit(10000)) { throw 'RuntimeOnly could not stop a verified demo service.' }
        }
    }
    $processInfo = @{}
    foreach ($service in $services) {
        if (Get-NetTCPConnection -State Listen -LocalPort $service.Port -ErrorAction SilentlyContinue) {
            throw 'RuntimeOnly refuses a port acquired by another process during restart.'
        }
        $arguments = '"' + $service.Script + '"' + $service.Extra
        $started = Start-Process -FilePath $nodePath -ArgumentList $arguments -WorkingDirectory (Join-Path $projectRoot $service.Directory) -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $demoRoot "$($service.Name).out.log") -RedirectStandardError (Join-Path $demoRoot "$($service.Name).err.log")
        $processInfo[$service.Name] = @{ Id = $started.Id; StartTime = $started.StartTime.ToUniversalTime().ToString('o') }
        $processInfo | ConvertTo-Json | Set-Content -LiteralPath $processFile -Encoding UTF8
        try { Wait-Http $service.Url } catch { throw 'RuntimeOnly service failed readiness; inspect the local demo logs.' }
    }
}

function Invoke-Checked {
    param([string]$Program, [string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "Command failed: $Program $Arguments" }
}

function Wait-Http {
    param([string]$Url)
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        try {
            $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 2
            if ($response.StatusCode -eq 200) { return }
        } catch { Start-Sleep -Milliseconds 500 }
    }
    throw "Service did not become ready: $Url. See logs in $demoRoot."
}

# These variables apply to this process and its children, without replacing any .env files.
$demoEnvironment = @{
    DATABASE_URL = "postgresql://scmu_demo@127.0.0.1:${DatabasePort}/scmu_demo"
    PORT = "$ApiPort"
    FRONTEND_URL = "http://localhost:$FrontendPort"
    VITE_API_URL = "http://localhost:$ApiPort"
    JWT_EXPIRES_IN = '7d'
    NODE_ENV = 'production'
}
$savedEnvironment = @{}
foreach ($key in $demoEnvironment.Keys) {
    $savedEnvironment[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
    [Environment]::SetEnvironmentVariable($key, $demoEnvironment[$key], 'Process')
}
$savedEnvironment['JWT_SECRET'] = [Environment]::GetEnvironmentVariable('JWT_SECRET', 'Process')
$secretFile = Join-Path $demoRoot 'jwt-secret'
if (!(Test-Path $secretFile)) {
    if ($RuntimeOnly) { throw 'RuntimeOnly prerequisite missing: existing JWT secret.' }
    $secretBytes = New-Object byte[] 48
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    $random.GetBytes($secretBytes)
    $random.Dispose()
    [IO.File]::WriteAllText($secretFile, [Convert]::ToBase64String($secretBytes))
}
$env:JWT_SECRET = [IO.File]::ReadAllText($secretFile)

try {
    if ($RuntimeOnly) {
        Invoke-RuntimeOnlyServices
        Write-Host 'SCMU runtime services ready.' -ForegroundColor Green
        return
    }
    # Windows locks Prisma's native DLL while the API is running. Stop only
    # processes created by this demo before regenerating the client or rebuilding.
    $processFile = Join-Path $demoRoot 'processes.json'
    if (Test-Path $processFile) {
        $previousServices = Get-Content $processFile -Raw | ConvertFrom-Json
        foreach ($service in $previousServices.PSObject.Properties) {
            $serviceProcess = Get-Process -Id $service.Value.Id -ErrorAction SilentlyContinue
            if ($serviceProcess -and $serviceProcess.ProcessName -eq 'node' -and $serviceProcess.StartTime.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.ffffffZ') -eq ([datetimeoffset]$service.Value.StartTime).UtcDateTime.ToString('yyyy-MM-ddTHH:mm:ss.ffffffZ')) {
                Stop-Process -Id $serviceProcess.Id
                if (!$serviceProcess.WaitForExit(10000)) { throw "Failed to stop demo service: $($service.Name)" }
            }
        }
    }
    if (!(Test-Path (Join-Path $databaseRoot 'PG_VERSION'))) {
        Invoke-Checked (Join-Path $PostgresBin 'initdb.exe') @('-D', $databaseRoot, '-U', 'scmu_demo', '--auth=trust', '--encoding=UTF8', '--locale=C')
    }
    # This isolated demo cluster accepts local loopback connections only.
    & (Join-Path $PostgresBin 'pg_ctl.exe') -D $databaseRoot status 2>$null
    if ($LASTEXITCODE -ne 0) {
        Invoke-Checked (Join-Path $PostgresBin 'pg_ctl.exe') @('-D', $databaseRoot, '-l', (Join-Path $demoRoot 'postgres.log'), '-o', "-h 127.0.0.1 -p $DatabasePort", '-w', 'start')
    }
    $databaseExists = & (Join-Path $PostgresBin 'psql.exe') -h 127.0.0.1 -p $DatabasePort -U scmu_demo -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = 'scmu_demo'"
    if ($LASTEXITCODE -ne 0) { throw 'Cannot connect to the demo PostgreSQL cluster.' }
    if ($databaseExists -ne '1') {
        Invoke-Checked (Join-Path $PostgresBin 'createdb.exe') @('-h', '127.0.0.1', '-p', "$DatabasePort", '-U', 'scmu_demo', 'scmu_demo')
    }

    Push-Location (Join-Path $projectRoot 'backend')
    try {
        if (!(Test-Path 'node_modules/@prisma/client/package.json')) {
            Invoke-Checked 'npm.cmd' @('ci', '--cache', '.npm-cache', '--no-audit', '--no-fund')
        }
        Invoke-Checked 'node' @('node_modules/prisma/build/index.js', 'generate')
        Invoke-Checked 'node' @('node_modules/prisma/build/index.js', 'migrate', 'deploy')
        if (!$SkipSeed) { Invoke-Checked 'node' @('prisma/seed.js') }
        New-Item -ItemType Directory -Path 'uploads/pods' -Force | Out-Null
    } finally { Pop-Location }

    Push-Location (Join-Path $projectRoot 'frontend')
    try {
        if (!(Test-Path 'node_modules/vite/package.json')) {
            Invoke-Checked 'npm.cmd' @('ci', '--cache', '.npm-cache', '--no-audit', '--no-fund')
        }
        Invoke-Checked 'npm.cmd' @('run', 'build')
    } finally { Pop-Location }

    $nodePath = (Get-Command node.exe).Source
    $processFile = Join-Path $demoRoot 'processes.json'
    $processInfo = @{}
    if (Test-Path $processFile) {
        $previous = Get-Content $processFile -Raw | ConvertFrom-Json
        foreach ($property in $previous.PSObject.Properties) { $processInfo[$property.Name] = $property.Value }
    }
    foreach ($service in @(
        @{ Name = 'backend'; Port = $ApiPort; Directory = 'backend'; Arguments = @('server.js'); Url = "http://127.0.0.1:$ApiPort/health" },
        @{ Name = 'frontend'; Port = $FrontendPort; Directory = 'frontend'; Arguments = @('node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', "$FrontendPort", '--strictPort'); Url = "http://127.0.0.1:$FrontendPort" }
    )) {
        $listener = Get-NetTCPConnection -State Listen -LocalPort $service.Port -ErrorAction SilentlyContinue
        if ($listener) {
            $owned = $processInfo[$service.Name]
            $existingProcess = if ($owned) { Get-Process -Id $owned.Id -ErrorAction SilentlyContinue }
            if (!$owned -or !$existingProcess -or $listener[0].OwningProcess -ne $owned.Id -or $existingProcess.StartTime.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.ffffffZ') -ne ([datetimeoffset]$owned.StartTime).UtcDateTime.ToString('yyyy-MM-ddTHH:mm:ss.ffffffZ')) {
                throw "Port $($service.Port) is already used by another process. Choose another demo port or stop that service."
            }
        } else {
            $serviceProcess = Start-Process -FilePath $nodePath -ArgumentList $service.Arguments -WorkingDirectory (Join-Path $projectRoot $service.Directory) -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $demoRoot "$($service.Name).out.log") -RedirectStandardError (Join-Path $demoRoot "$($service.Name).err.log")
            $processInfo[$service.Name] = @{ Id = $serviceProcess.Id; StartTime = $serviceProcess.StartTime.ToUniversalTime().ToString('o') }
            $processInfo | ConvertTo-Json | Set-Content $processFile -Encoding UTF8
        }
        Wait-Http $service.Url
    }
    Write-Host "SCMU demo ready: http://localhost:$FrontendPort" -ForegroundColor Green
    Write-Host "API health: http://localhost:$ApiPort/health"
    Write-Host 'Direktur (Super Admin): admin@scmu.local / Admin@1234'
    Write-Host 'Admin operasional: operasional@scmu.local / Ops@1234'
} finally {
    foreach ($key in $savedEnvironment.Keys) {
        [Environment]::SetEnvironmentVariable($key, $savedEnvironment[$key], 'Process')
    }
}
