param(
    [int]$Port = 8314,
    [ValidateSet("demo", "stress")]
    [string]$Fixture = "demo",
    [int]$Workers = 4
)

$ErrorActionPreference = "Stop"
$SemesterDir = Split-Path -Parent $PSScriptRoot
$JarPath = Join-Path $SemesterDir "target\imdad-sim.jar"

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

Write-Host "Starting Imdad SE314 Simulation from $JarPath on http://127.0.0.1:$Port/ ..."
& $JavaExe -ea -jar $JarPath --port $Port --fixture $Fixture --workers $Workers
exit $LASTEXITCODE
