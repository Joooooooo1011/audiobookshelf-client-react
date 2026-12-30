# Builds the program again after a change in src. Close the program first.
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
dotnet publish "$PSScriptRoot\src\AudiobookPlayer.csproj" -c Release -o "$PSScriptRoot\app"
