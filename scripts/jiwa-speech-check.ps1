$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$voice = [System.Speech.Synthesis.SpeechSynthesizer]::new()
$audio = [IO.MemoryStream]::new()
$engine = [System.Speech.Recognition.SpeechRecognitionEngine]::new([Globalization.CultureInfo]::GetCultureInfo('en-US'))
try {
    $voice.SetOutputToWaveStream($audio)
    $voice.Speak("open notepad")
    $voice.SetOutputToNull()
    $audio.Position = 0
    $engine.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
    $engine.SetInputToWaveStream($audio)
    $result = $engine.Recognize()
    if ($null -eq $result) { throw 'No recognition' }
    Write-Output ($result.Text + " confidence " + $result.Confidence)
    if ($result.Text -notmatch '^open notepad[.!]?$' -or $result.Confidence -lt 0.5) {throw 'Unexpected transcript'}
} finally {
    $engine.Dispose()
    $voice.Dispose()
    $audio.Dispose()
}
