# Settings and a small project for a first look at the app. Sourced by linux.sh and mac.sh.
cd "$(dirname "$0")"
rm -rf out work && mkdir -p out work/cfg work/project/src
export CODEGRAVITY_CONFIG_DIR="$PWD/work/cfg"
echo '# Hello' > work/project/README.md
cp ../e2e/files/{sample.doc,show.ppt} work/project/
echo 'console.log("hello")' > work/project/src/main.js
cat > work/cfg/config.json <<JSON
{ "username": "demo", "workspacePath": "$PWD/work/project", "provider": "claude", "model": "claude-opus-5-6", "language": "en", "theme": "dark", "apiKeys": { "claude": "a-key-in-plain-text" } }
JSON
