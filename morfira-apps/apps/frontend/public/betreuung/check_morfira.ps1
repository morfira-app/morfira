<#
  check_morfira.ps1 - Zustand einer Morfira-Instanz fuer RMM- und Monitoring-Werkzeuge (ADR 0514).

  Fragt den Statusbericht der Instanz ab und gibt ihn als Zeile eines Monitoring-Plugins aus:
    MORFIRA CRITICAL - offen: sicherungExtern, alarmEmpfaenger | 'offen_muss'=2;;;0 ...
  Exit-Code nach Monitoring-Plugin-Konvention: 0 OK, 1 WARNING, 2 CRITICAL, 3 UNKNOWN.
  Mit -Datto im Format eines Datto-RMM-Komponenten-Monitors (Exit 0 = in Ordnung, 1 = Alarm).

  Aufruf (das Token besser ueber die Umgebung als ueber die Kommandozeile):
    $env:MORFIRA_URL = 'https://morfira.kunde.local'; $env:MORFIRA_TOKEN = 'mfb_...'
    .\check_morfira.ps1 [-Url ...] [-Token ...] [-SkipCertificateCheck] [-Datto]

  Anlegen unter Verwaltung > Betrieb > "Was sieht mein Betreuer?". Laeuft mit Windows PowerShell 5.1
  und PowerShell 7.
#>
param(
  [string]$Url = $env:MORFIRA_URL,
  [string]$Token = $env:MORFIRA_TOKEN,
  [switch]$SkipCertificateCheck,
  [switch]$Datto
)

function Ausgabe([string]$Status, [string]$Text) {
  $code = switch ($Status) { 'OK' { 0 } 'WARNING' { 1 } 'CRITICAL' { 2 } default { 3 } }
  if ($Datto) {
    Write-Output '<-Start Result->'
    Write-Output "STATUS=$Text"
    Write-Output '<-End Result->'
    if ($code -eq 0) { exit 0 } else { exit 1 }
  }
  Write-Output $Text
  exit $code
}

if (-not $Url) { Ausgabe 'UNKNOWN' 'MORFIRA UNKNOWN - keine Adresse (MORFIRA_URL oder -Url)' }
if (-not $Token) { Ausgabe 'UNKNOWN' 'MORFIRA UNKNOWN - kein Token (MORFIRA_TOKEN oder -Token)' }

$ziel = $Url.TrimEnd('/') + '/api/betreuung/status?format=plugin'
$kopf = @{ Authorization = "Bearer $Token" }
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

try {
  if ($SkipCertificateCheck -and $PSVersionTable.PSVersion.Major -ge 6) {
    $antwort = Invoke-WebRequest -Uri $ziel -Headers $kopf -TimeoutSec 20 -UseBasicParsing -SkipCertificateCheck
  } else {
    if ($SkipCertificateCheck) {
      [Net.ServicePointManager]::ServerCertificateValidationCallback = { $true }
    }
    $antwort = Invoke-WebRequest -Uri $ziel -Headers $kopf -TimeoutSec 20 -UseBasicParsing
  }
} catch {
  $http = $null
  if ($_.Exception.Response) { $http = [int]$_.Exception.Response.StatusCode }
  # Ein nicht vertrautes Zertifikat ist kein Netzproblem: Eine Instanz im Hausnetz hat oft eines ihrer
  # eigenen Zertifizierungsstelle. PowerShell 7 meldet es als AuthenticationException in der Kette,
  # Windows PowerShell 5.1 als WebException mit Status TrustFailure.
  $e = $_.Exception
  while ($e) {
    if ($e -is [System.Security.Authentication.AuthenticationException] -or
        ($e -is [System.Net.WebException] -and $e.Status -eq [System.Net.WebExceptionStatus]::TrustFailure)) {
      Ausgabe 'UNKNOWN' 'MORFIRA UNKNOWN - Zertifikat nicht vertraut - CA der Instanz einspielen oder -SkipCertificateCheck'
    }
    $e = $e.InnerException
  }
  switch ($http) {
    401 { Ausgabe 'UNKNOWN' 'MORFIRA UNKNOWN - Token ungueltig, abgelaufen oder widerrufen (HTTP 401)' }
    403 { Ausgabe 'UNKNOWN' 'MORFIRA UNKNOWN - Fernbetreuung abgeschaltet oder Berechtigung fehlt (HTTP 403)' }
    $null { Ausgabe 'UNKNOWN' 'MORFIRA UNKNOWN - nicht erreichbar' }
    default { Ausgabe 'UNKNOWN' "MORFIRA UNKNOWN - unerwartete Antwort (HTTP $http)" }
  }
}

$zeile = ($antwort.Content -split "`n")[0].Trim()
$status = ($zeile -split ' ')[1]
if ($status -in @('OK', 'WARNING', 'CRITICAL', 'UNKNOWN')) { Ausgabe $status $zeile }
Ausgabe 'UNKNOWN' 'MORFIRA UNKNOWN - Antwort nicht lesbar'
