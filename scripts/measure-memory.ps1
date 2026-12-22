# Run after startup and again after 60 seconds of inactivity.
# Counts private resident pages only, excluding WebViews hosted by other apps.
[CmdletBinding()]
param(
    [int]$AppId = 0
)

$ErrorActionPreference = 'Stop'
$apps = @(Get-Process -Name next-gestures | Where-Object { !$AppId -or $_.Id -eq $AppId })
if ($apps.Count -ne 1) {
    throw 'Specify one running NextGestures process with -AppId.'
}
$app = $apps[0]
$roles = @{}
$roles[[int]$app.Id] = 'NextGestures'
$webviews = @(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'")
do {
    $before = $roles.Count
    foreach ($child in $webviews) {
        if (!$roles.ContainsKey([int]$child.ParentProcessId)) { continue }
        $roles[[int]$child.ProcessId] = if ($child.CommandLine -match '--type=([^\s]+)') {
            $Matches[1]
        } else {
            'WebView2'
        }
    }
} while ($before -ne $roles.Count)

$rows = @(Get-CimInstance Win32_PerfFormattedData_PerfProc_Process |
    Where-Object { $roles.ContainsKey([int]$_.IDProcess) } |
    ForEach-Object {
        [pscustomobject]@{
            PID = $_.IDProcess
            Role = $roles[[int]$_.IDProcess]
            PrivateMiB = [math]::Round($_.WorkingSetPrivate / 1MB, 2)
        }
    })
if ($rows.Count -ne $roles.Count) {
    Write-Warning 'Process list changed or counters unavailable. Repeat when the app is idle.'
}
$rows | Sort-Object PrivateMiB -Descending | Format-Table -AutoSize
'NextGestures {0} | Total private working set {1:N1} MiB' -f $app.MainModule.FileVersionInfo.ProductVersion, ($rows | Measure-Object PrivateMiB -Sum).Sum
