# generer-narration.ps1 — Narration préenregistrée de la visite des poumons (un MP3 par chapitre).
#
# Sert de repli quand la synthèse vocale du navigateur manque (navigateur du casque Quest, par exemple).
# Les textes viennent de src/assets/missions/missions.json (lungs.apercu.chapitres) : modifier le texte,
# puis relancer ce script, garde voix et sous-titres identiques.
#
# Utilisation (PowerShell, à la racine du projet) :
#   powershell -ExecutionPolicy Bypass -File src/assets/models/tools/narration/generer-narration.ps1
#   options : -Voice "Microsoft Hortense Desktop" -Rate 0 (de -10 à 10)
#
# Prérequis : Windows avec une voix française installée (Paramètres > Heure et langue > Voix),
# et ffmpeg dans le PATH (conversion en MP3 mono 64 kbit/s).
# Pour utiliser votre propre voix : enregistrez lungs-01.mp3 … lungs-09.mp3 (un fichier par chapitre,
# même texte que les sous-titres) et déposez-les dans src/assets/audio/narration/.
param(
	[string]$Voice = 'Microsoft Hortense Desktop',
	[int]$Rate = 0
)

$ErrorActionPreference = 'Stop'
# Racine du projet : ce script est dans src/assets/models/tools/narration/ (5 dossiers plus bas).
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..\..\..\..')
$content = Get-Content (Join-Path $root 'src\assets\missions\missions.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$chapters = ($content.levels | Where-Object { $_.id -eq 'lungs' }).apercu.chapitres
$out = Join-Path $root 'src\assets\audio\narration'
New-Item -ItemType Directory -Force $out | Out-Null

Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$synth.SelectVoice($Voice)
$synth.Rate = $Rate

$i = 0
foreach ($chapter in $chapters) {
	$i++
	$name = 'lungs-{0:D2}' -f $i
	$wav = Join-Path $out "$name.wav"   # fichier intermédiaire, supprimé après conversion
	# Mêmes remplacements que Voice.mjs : les formules chimiques sont lues en toutes lettres.
	$sub2 = [string][char]0x2082   # indice « ₂ »
	$text = $chapter.texte -replace "CO$sub2", 'dioxyde de carbone' -replace "O$sub2", 'dioxygène'
	$synth.SetOutputToWaveFile($wav)
	$synth.Speak($text)
	$synth.SetOutputToNull()
	& ffmpeg -loglevel error -y -i $wav -ac 1 -ar 24000 -b:a 64k (Join-Path $out "$name.mp3")
	Remove-Item -LiteralPath $wav
	Write-Host "$name.mp3 : $($chapter.titre)"
}
$synth.Dispose()
