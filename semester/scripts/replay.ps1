param(
    [Parameter(Mandatory = $true)]
    [string]$Journal
)

$ErrorActionPreference = "Stop"
$SemesterDir = Split-Path -Parent $PSScriptRoot
$JarPath = Join-Path $SemesterDir "target\imdad-sim.jar"
$ResolvedJournal = Resolve-Path -Path $Journal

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

& $JavaExe -ea -jar $JarPath --replay $ResolvedJournal.Path
exit $LASTEXITCODE
