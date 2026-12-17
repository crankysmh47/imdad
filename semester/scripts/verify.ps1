param(
    [switch]$Offline
)

$ErrorActionPreference = "Stop"
$SemesterDir = Split-Path -Parent $PSScriptRoot
$RepoRoot = Split-Path -Parent $SemesterDir

function Resolve-Jdk21 {
    $localJdk = Join-Path $SemesterDir ".tools\jdk-21"
    if (Test-Path (Join-Path $localJdk "bin\java.exe")) {
        return $localJdk
    }
    if ($env:JAVA_HOME -and (Test-Path (Join-Path $env:JAVA_HOME "bin\java.exe"))) {
        $prevEap = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        $verOut = & (Join-Path $env:JAVA_HOME "bin\java.exe") -version 2>&1 | Out-String
        $ErrorActionPreference = $prevEap
        if ($verOut -match '"(\d+)') {
            if ([int]$Matches[1] -ge 21) { return $env:JAVA_HOME }
        }
    }
    if (Test-Path "D:\Extra Stuff\Java\jdk\bin\java.exe") {
        return "D:\Extra Stuff\Java\jdk"
    }
    throw "JDK 21+ not found. Stage JDK 21 in semester\.tools\jdk-21 or set JAVA_HOME."
}

function Invoke-Checked {
    param([string]$Label, [scriptblock]$Action)
    Write-Host "==> $Label"
    & $Action
    if ($LASTEXITCODE -ne 0) {
        throw "FAILED ($LASTEXITCODE): $Label"
    }
}

$env:JAVA_HOME = Resolve-Jdk21
$JavaExe = Join-Path $env:JAVA_HOME "bin\java.exe"
$Mvnw = Join-Path $SemesterDir "mvnw.cmd"
$VenvPy = Join-Path $RepoRoot ".venv\Scripts\python.exe"

if (-not (Test-Path $VenvPy)) {
    if ($Offline) {
        throw "Offline mode requires pre-created .venv at $VenvPy"
    }
    Invoke-Checked "Create Python .venv" { python -m venv (Join-Path $RepoRoot ".venv") }
    Invoke-Checked "Install Python requirements" {
        & $VenvPy -m pip install -r (Join-Path $RepoRoot "requirements.txt") httpx pytest
    }
}

$MvnOfflineArgs = if ($Offline) { @("-o") } else { @() }
$EvidenceDir = Join-Path $SemesterDir "evidence\tests"
New-Item -ItemType Directory -Force -Path $EvidenceDir | Out-Null

Push-Location $SemesterDir
try {
    Invoke-Checked "Maven clean verify (-ea + JaCoCo + shade)" {
        if ($Offline) { & $Mvnw "-o" "clean" "verify" } else { & $Mvnw "clean" "verify" }
    }
    Invoke-Checked "Maven Javadoc check (doclint=all)" {
        if ($Offline) { & $Mvnw "-o" "javadoc:javadoc" } else { & $Mvnw "javadoc:javadoc" }
    }
} finally {
    Pop-Location
}

Push-Location $RepoRoot
try {
    Invoke-Checked "Python bridge and bug-sprint tests" {
        & $VenvPy -m pytest "semester\bridge"
    }
    Invoke-Checked "Inherited check: checks/smoke.py" {
        & $VenvPy "checks\smoke.py"
    }
    Invoke-Checked "Inherited check: checks/location.py" {
        & $VenvPy "checks\location.py"
    }
    Invoke-Checked "Inherited check: checks/next_release.py" {
        & $VenvPy "checks\next_release.py"
    }
    Invoke-Checked "Inherited check: backend/verify.py" {
        & $VenvPy "backend\verify.py"
    }
    Invoke-Checked "Inherited check: web/tests/run_tests.mjs" {
        & node --test "web\tests\run_tests.mjs"
    }

    # Ephemeral-port JAR smoke start -> Python Urdu producer -> journal export -> headless replay -> stop
    $JarPath = Join-Path $SemesterDir "target\imdad-sim.jar"
    $SmokePort = 18314
    $ErrLog = [System.IO.Path]::GetTempFileName()
    $OutLog = [System.IO.Path]::GetTempFileName()
    $Proc = Start-Process -FilePath $JavaExe `
        -ArgumentList @("-ea", "-jar", "`"$JarPath`"", "--port", "$SmokePort") `
        -RedirectStandardOutput $OutLog `
        -RedirectStandardError $ErrLog `
        -PassThru `
        -WindowStyle Hidden
    try {
        $Ready = $false
        for ($i = 0; $i -lt 50; $i++) {
            if ($Proc.HasExited) {
                $errTxt = $Proc.StandardError.ReadToEnd()
                throw "Simulation JAR exited early ($($Proc.ExitCode)): $errTxt"
            }
            try {
                $h = Invoke-RestMethod -Uri "http://127.0.0.1:$SmokePort/sim/v1/health" -TimeoutSec 2
                if ($h.mode -eq "simulation") { $Ready = $true; break }
            } catch {
                Start-Sleep -Milliseconds 150
            }
        }
        if (-not $Ready) { throw "Simulation JAR failed to become healthy on port $SmokePort" }

        Invoke-Checked "Offline Python producer against live JAR" {
            & $VenvPy -m "semester.bridge.produce" --scenario urdu --base "http://127.0.0.1:$SmokePort" --run-id "demo1"
        }

        $SmokeJournal = Join-Path $EvidenceDir "verify-smoke.jsonl"
        Invoke-WebRequest -Uri "http://127.0.0.1:$SmokePort/sim/v1/journal" -OutFile $SmokeJournal -TimeoutSec 5
        Invoke-Checked "Headless journal replay of smoke run" {
            & $JavaExe -ea -jar $JarPath --replay $SmokeJournal
        }
    } finally {
        if ($Proc -and -not $Proc.HasExited) {
            Stop-Process -Id $Proc.Id -Force -ErrorAction SilentlyContinue
            $Proc.WaitForExit(3000) | Out-Null
        }
        Remove-Item -Force -ErrorAction SilentlyContinue $OutLog, $ErrLog
    }
} finally {
    Pop-Location
}

$SummaryMd = Join-Path $EvidenceDir "verify-summary.md"
$SummaryJson = Join-Path $EvidenceDir "verify-summary.json"
$ModeLabel = if ($Offline) { "offline" } else { "online-or-cached" }

$prevEap = $ErrorActionPreference
$ErrorActionPreference = "Continue"
$rawJavaVer = (& $JavaExe -version 2>&1 | Select-Object -First 1).ToString()
$ErrorActionPreference = $prevEap
$JavaVerLine = if ($rawJavaVer -match '"([^"]+)"') { "JDK $($Matches[1])" } else { $rawJavaVer.Trim() }
$ReportObj = [ordered]@{
    mode = $ModeLabel
    javaVersion = "$JavaVerLine"
    passedChecks = @(
        "mvnw clean verify (37 Java tests with -ea, JaCoCo, shaded JAR)",
        "mvnw javadoc:javadoc (doclint=all)",
        "pytest semester/bridge (7 Python bridge and bug-sprint tests)",
        "checks/smoke.py",
        "checks/location.py",
        "checks/next_release.py",
        "backend/verify.py",
        "node --test web/tests/run_tests.mjs",
        "ephemeral JAR smoke + bridge urdu + headless journal replay"
    )
    excludedChecks = @(
        @{ name = "backend/benchmark_live.py"; reason = "Requires external Groq API keys and live network access (excluded in offline verification)" }
    )
}
$ReportObj | ConvertTo-Json -Depth 4 | Set-Content -Path $SummaryJson -Encoding UTF8

@"
# Verification Summary ($ModeLabel)

- **Java:** ``$JavaVerLine``
- **All required checks passed.**
- **Excluded (not counted as passed):** ``backend/benchmark_live.py`` (requires live Groq API key and external internet access).
- **JaCoCo Report:** ``semester/target/site/jacoco/index.html``
- **JSON Summary:** ``semester/evidence/tests/verify-summary.json``
"@ | Set-Content -Path $SummaryMd -Encoding UTF8

Write-Host ""
Write-Host "ALL VERIFICATIONS PASSED ($ModeLabel)"
Write-Host "Summary MD   : $SummaryMd"
Write-Host "Summary JSON : $SummaryJson"
Write-Host "JaCoCo HTML  : $(Join-Path $SemesterDir 'target\site\jacoco\index.html')"
