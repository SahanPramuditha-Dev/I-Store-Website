param(
    [Parameter(Mandatory)]
    [ValidateRange(1, 2147483647)]
    [int]$RootProcessId,

    [ValidateRange(1, 86400)]
    [int]$DurationSeconds = 300,

    [ValidateRange(1, 60)]
    [int]$IntervalSeconds = 5
)

$rootProcess = Get-Process -Id $RootProcessId -ErrorAction Stop
$deadline = (Get-Date).AddSeconds($DurationSeconds)

do {
    $snapshot = Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, WorkingSetSize, PrivatePageCount -ErrorAction Stop
    $currentRoot = Get-Process -Id $RootProcessId -ErrorAction SilentlyContinue
    if (!$currentRoot -or $currentRoot.StartTime -ne $rootProcess.StartTime) {
        break
    }

    $childrenByParent = $snapshot | Group-Object -Property ParentProcessId -AsHashTable
    $tree = [System.Collections.Generic.HashSet[uint32]]::new()
    $pending = [System.Collections.Generic.Queue[uint32]]::new()
    $pending.Enqueue([uint32]$RootProcessId)
    while ($pending.Count -gt 0) {
        $processId = $pending.Dequeue()
        if ($tree.Add($processId)) {
            foreach ($child in $childrenByParent[$processId]) {
                $pending.Enqueue($child.ProcessId)
            }
        }
    }

    $members = $snapshot | Where-Object { $tree.Contains($_.ProcessId) }
    $workingSet = ($members | Measure-Object -Property WorkingSetSize -Sum).Sum
    $privateBytes = ($members | Measure-Object -Property PrivatePageCount -Sum).Sum
    [pscustomobject]@{
        Timestamp = (Get-Date).ToString("o")
        Processes = $tree.Count
        WorkingSetMiB = [math]::Round($workingSet / 1MB, 1)
        PrivateMiB = [math]::Round($privateBytes / 1MB, 1)
    }

    if ((Get-Date).AddSeconds($IntervalSeconds) -ge $deadline) {
        break
    }
    Start-Sleep -Seconds $IntervalSeconds
} while ((Get-Date) -lt $deadline)
