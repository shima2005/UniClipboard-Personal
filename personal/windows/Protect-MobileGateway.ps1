# Restrict only the UniClipboard v1 mobile TCP gateway. No changes unless -Apply.
[CmdletBinding(SupportsShouldProcess)]
param(
    [switch]$Apply,
    [switch]$Remove,
    [ValidateRange(1,65535)][int]$Port = 42720
)
$ErrorActionPreference = 'Stop'
$prefix = "UniClipboardPersonal-$Port-"
$existing = @(Get-NetFirewallRule -Name "$prefix*" -ErrorAction SilentlyContinue)
if ($Remove) {
    if (-not $Apply) { $existing | Select-Object Name, Enabled, Action; return }
    if ($PSCmdlet.ShouldProcess("Personal gateway rules for TCP $Port", 'Remove')) {
        $existing | Remove-NetFirewallRule
    }
    return
}
$tailscale = Get-Command tailscale.exe -ErrorAction Stop
$ip = (& $tailscale.Source ip -4 | Select-Object -First 1).Trim()
$parsed = $null
if (-not [Net.IPAddress]::TryParse($ip, [ref]$parsed) -or $parsed.AddressFamily -ne 'InterNetwork') {
    throw 'Tailscale must be connected with an IPv4 address.'
}
$b = $parsed.GetAddressBytes()
if ($b[0] -ne 100 -or $b[1] -lt 64 -or $b[1] -gt 127) { throw 'Not a Tailscale IPv4 address.' }
$tailAdapters = @(Get-NetIPAddress -AddressFamily IPv4 -IPAddress $ip)
if ($tailAdapters.Count -ne 1 -or $tailAdapters[0].InterfaceAlias -notmatch 'Tailscale') { throw 'Cannot identify a unique Tailscale adapter.' }
$alias = $tailAdapters[0].InterfaceAlias
function Convert-IPv4([uint64]$n) {
    return (@(($n -shr 24), (($n -shr 16) -band 255), (($n -shr 8) -band 255), ($n -band 255)) -join '.')
}
[uint64]$n = ([uint64]$b[0] * 16777216) + ([uint64]$b[1] * 65536) + ([uint64]$b[2] * 256) + $b[3]
$before = '0.0.0.0-' + (Convert-IPv4 ($n - 1))
$after = (Convert-IPv4 ($n + 1)) + '-255.255.255.255'
$otherAliases = @(Get-NetAdapter -IncludeHidden | Where-Object { $_.Name -ne $alias } | Select-Object -ExpandProperty Name -Unique)
$profiles = @(Get-NetFirewallProfile)
if (@($profiles | Where-Object { -not $_.Enabled }).Count) { throw 'Enable Windows Firewall on all profiles first.' }
$plan = @(
    @{Name='block-other-local'; Action='Block'; LocalAddress=@($before,$after,'::/0')},
    @{Name='block-other-remote'; Action='Block'; RemoteAddress=@('0.0.0.0-100.63.255.255','100.128.0.0-255.255.255.255','::/0')}
)
if ($otherAliases.Count) { $plan += @{Name='block-other-adapters'; Action='Block'; InterfaceAlias=$otherAliases} }
$plan += @{Name='allow-tailnet'; Action='Allow'; LocalAddress=$ip; RemoteAddress='100.64.0.0/10'; InterfaceAlias=$alias}
$plan | ForEach-Object { [pscustomobject]$_ } | Format-List
if (-not $Apply) { Write-Host 'Preview only. Re-run with -Apply after review.'; return }
if ($existing.Count) { throw 'Existing Personal rules found. Disable mobile sync, remove old rules with -Remove -Apply, then apply again.' }
if (-not $PSCmdlet.ShouldProcess("TCP $Port mobile gateway", 'Install scoped firewall rules')) { return }
foreach ($item in $plan) {
    $params = $item.Clone()
    $params.Name = $prefix + $item.Name
    $params.DisplayName = $params.Name
    $params.Direction = 'Inbound'
    $params.Protocol = 'TCP'
    $params.LocalPort = $Port
    $params.Profile = 'Any'
    $params.Enabled = 'True'
    New-NetFirewallRule @params | Out-Null
}
Get-NetFirewallRule -Name "$prefix*" | Select-Object Name, Enabled, Action
Write-Host 'Verify access from a paired tailnet device and denial from a non-tailnet device before enabling real clipboard data.'
