# Generate an app-specific non-exportable client key for the current Windows user.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Origin,
    [Parameter(Mandatory)][string]$RootCertificate,
    [string]$ProfileDirectory = (Join-Path $env:APPDATA "HatchAI")
)
$ErrorActionPreference = 'Stop'
$address = [Uri]$Origin
if ($address.Scheme -ne "https" -or $address.HostNameType -ne "IPv4" -or $Origin -cne $address.GetLeftPart([UriPartial]::Authority)) {
    throw 'Expected the exact HTTPS origin with an IPv4 address.'
}
$ca = Get-Content -LiteralPath $RootCertificate -Raw
if ($ca -match 'PRIVATE KEY' -or $ca -notmatch 'BEGIN CERTIFICATE') { throw 'Supply the public CA certificate.' }
$directory = New-Item -ItemType Directory -Force -Path $ProfileDirectory
$config = Join-Path $directory.FullName 'personal.json'
$public = Join-Path $directory.FullName 'windows-client.pem'
if ((Test-Path -LiteralPath $config) -or (Test-Path -LiteralPath $public)) {
    throw 'An enrollment exists. Keep the current files to retain access.'
}
$cert = New-SelfSignedCertificate -Type Custom -Subject "CN=HatchAI Windows $([guid]::NewGuid().ToString('N'))" -CertStoreLocation 'Cert:\CurrentUser\My' -KeyAlgorithm RSA -KeyLength 3072 -KeyExportPolicy NonExportable -KeyUsage DigitalSignature -HashAlgorithm SHA256 -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.2','2.5.29.19={critical}{text}ca=0') -NotAfter (Get-Date).AddYears(3)
$pem = "-----BEGIN CERTIFICATE-----`n" + [Convert]::ToBase64String($cert.RawData, [Base64FormattingOptions]::InsertLineBreaks) + "`n-----END CERTIFICATE-----`n"
[IO.File]::WriteAllText($public,$pem)
[IO.File]::WriteAllText($config,(@{origin=$Origin;ca=[string]$ca;device=$pem} | ConvertTo-Json))
Write-Output "Public certificate to enroll on your host: $public"
Write-Output ([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($cert.RawData)))
