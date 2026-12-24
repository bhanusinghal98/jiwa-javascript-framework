param([switch]$Speak)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Speech
if ($Speak) {
    $speaker = [System.Speech.Synthesis.SpeechSynthesizer]::new()
    try { $speaker.Speak([Console]::ReadLine()) } finally { $speaker.Dispose() }
    exit
}
$engine = [System.Speech.Recognition.SpeechRecognitionEngine]::new([Globalization.CultureInfo]::GetCultureInfo('en-US'))
try {
    $engine.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
    $engine.SetInputToDefaultAudioDevice()
    [Console]::WriteLine('READY')
    while ($true) {
        $r = $engine.Recognize([TimeSpan]::FromSeconds(4))
        if ($null -ne $r -and $r.Confidence -ge 0.50) {
            [Console]::WriteLine('TEXT ' + $r.Text)
        }
    }
} finally { $engine.Dispose() }
