param(
    [Parameter(Mandatory)][string]$Directory,
    [Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version,
    [switch]$RequireSignature
)

$ErrorActionPreference = 'Stop'
$name = "E-Store-Setup-$Version.exe"
$installer = Get-Item -LiteralPath (Join-Path $Directory $name)
$blockmap = Get-Item -LiteralPath (Join-Path $Directory "$name.blockmap")
$manifest = Get-Content -LiteralPath (Join-Path $Directory 'latest.yml') -Raw
$stream = $installer.OpenRead()
$sha512 = [Security.Cryptography.SHA512]::Create()
try { $digest = [Convert]::ToBase64String($sha512.ComputeHash($stream)) }
finally { $stream.Dispose(); $sha512.Dispose() }

$patterns = @(
    "^version: $([regex]::Escape($Version))$",
    "^path: $([regex]::Escape($name))$",
    "^  - url: $([regex]::Escape($name))$",
    "^sha512: $([regex]::Escape($digest))$",
    "^    sha512: $([regex]::Escape($digest))$",
    "^    size: $($installer.Length)$"
)
foreach ($pattern in $patterns) {
    if ($manifest -cnotmatch "(?m)$($pattern.TrimEnd('$'))\r?$") {
        throw "Update metadata fails verification: $pattern"
    }
}
if ($installer.VersionInfo.ProductVersion -ne $Version) {
    throw "Installer product version does not match $Version."
}
if ($blockmap.Length -eq 0 -or (Get-ChildItem -LiteralPath $Directory -Filter '*.nsis.7z' -File)) {
    throw 'Expected a self-contained installer and its blockmap.'
}

$signature = Get-AuthenticodeSignature -LiteralPath $installer.FullName
if ($RequireSignature -and $signature.Status -ne 'Valid') {
    throw "Installer signature failed verification: $($signature.Status)"
}
Write-Output "Verified $name ($($installer.Length) bytes, signature: $($signature.Status))."
