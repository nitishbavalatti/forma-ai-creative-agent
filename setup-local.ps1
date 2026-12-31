# Windows x64. Install only in the user's private application directory.
$ErrorActionPreference='Stop'
$homeDir=if($env:FORMA_HOME){$env:FORMA_HOME}else{Join-Path $env:LOCALAPPDATA 'FormaAI'}
New-Item -ItemType Directory -Path $homeDir -Force | Out-Null
function Get-VerifiedAsset($url,$name,$sha){
 $dest=Join-Path $homeDir $name
 if(Test-Path -LiteralPath $dest){
  if((Get-FileHash -LiteralPath $dest).Hash -eq $sha){return}
  throw "Existing file has unexpected checksum: $dest"
 }
 $part=$dest+'.download'
 for($attempt=1;$attempt -le 30;$attempt++){
  curl.exe -fLS --retry 2 -C - -o $part $url
  if($LASTEXITCODE -eq 0){break}
  if($LASTEXITCODE -notin 18,28,35,56){throw "Failed to download $name. Run setup again to resume."}
  Start-Sleep -Seconds 2
 }
 if($LASTEXITCODE -ne 0){throw "Interrupted transfer. Rerun setup to resume."}
 if((Get-FileHash -LiteralPath $part).Hash -ne $sha){throw "Checksum mismatch for $name"}
 Move-Item -LiteralPath $part -Destination $dest
}
Get-VerifiedAsset 'https://github.com/leejet/stable-diffusion.cpp/releases/download/master-1352-400a530/sd-master-400a530-bin-win-vulkan-x64.zip' 'vulkan.zip' '8deed846e8ca3d3aff009f64bbde37b23719b9484e8fd091382640bfecce694a'
Expand-Archive -LiteralPath (Join-Path $homeDir 'vulkan.zip') -DestinationPath (Join-Path $homeDir 'bin') -Force
Get-VerifiedAsset 'https://huggingface.co/stabilityai/sd-turbo/resolve/b261bac6fd2cf515557d5d0707481eafa0485ec2/sd_turbo.safetensors' 'sd_turbo.safetensors' '3f067a1b943cf162f2b8f8588f6cf5824bd5b4c7d1d88d87164b9ca123616549'
Write-Output 'Ready. Restart npm start and choose Local AI.'