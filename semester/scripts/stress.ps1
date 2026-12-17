param(
    [int]$Workers = 4,
    [long]$Seed = 314,
    [int]$Reps = 20
)

$ErrorActionPreference = "Stop"
$SemesterDir = Split-Path -Parent $PSScriptRoot
$JarPath = Join-Path $SemesterDir "target\imdad-sim.jar"
$OutJson = Join-Path $SemesterDir "evidence\tests\stress-summary.json"
$OutMd = Join-Path $SemesterDir "evidence\tests\stress-summary.md"

if (-not (Test-Path $JarPath)) {
    throw "Shaded JAR not found at $JarPath. Run .\scripts\verify.ps1 first."
}

$JavaExe = if (Test-Path (Join-Path $SemesterDir ".tools\jdk-21\bin\java.exe")) {
    Join-Path $SemesterDir ".tools\jdk-21\bin\java.exe"
} elseif ($env:JAVA_HOME -and (Test-Path (Join-Path $env:JAVA_HOME "bin\java.exe"))) {
    Join-Path $env:JAVA_HOME "bin\java.exe"
} else {
    "D:\Extra Stuff\Java\jdk\bin\java.exe"
}

& $JavaExe -ea -jar $JarPath --stress --workers $Workers --seed $Seed --reps $Reps --out-json $OutJson --out-md $OutMd
if ($LASTEXITCODE -ne 0) {
    throw "Stress benchmark failed with exit code $LASTEXITCODE"
}
Write-Host "Stress JSON : $OutJson"
Write-Host "Stress MD   : $OutMd"
