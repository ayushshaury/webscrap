# Reads the words in pictures using the text recognition built into Windows.
# Input: a text file listing one picture per line. Output: a JSON file with a list of lines per picture.
param([string]$List, [string]$Out)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]

$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
function Wait-For($Operation, $Type) {
    $task = $asTask.MakeGenericMethod($Type).Invoke($null, @($Operation))
    $task.Wait()
    $task.Result
}

$reader = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if (-not $reader) { throw 'Windows has no text recognition for your language.' }

$pages = New-Object System.Collections.ArrayList
foreach ($path in [IO.File]::ReadAllLines($List)) {
    $file = Wait-For ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
    $stream = Wait-For ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    $decoder = Wait-For ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $picture = Wait-For ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $found = Wait-For ($reader.RecognizeAsync($picture)) ([Windows.Media.Ocr.OcrResult])
    $lines = @($found.Lines | ForEach-Object {
        $first = @($_.Words)[0].BoundingRect
        @{ text = $_.Text; x = [int]$first.X; y = [int]$first.Y; h = [int]$first.Height }
    })
    $null = $pages.Add(@{ lines = $lines; height = [int]$decoder.PixelHeight })
    $stream.Dispose()
}
[IO.File]::WriteAllText($Out, (ConvertTo-Json @{ pages = @($pages) } -Depth 5 -Compress))
