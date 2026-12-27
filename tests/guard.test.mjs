// 动手前检查：该拦的拦，不该拦的别拦。node --test tests/guard.test.mjs
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

const DESK = '/Users/someone/Desktop';
process.env.JARVIS_WORK_ROOTS = DESK;
process.env.JARVIS_ID_FOLDERS = `${DESK}/证件`;
const { judgeCommand, judgeCall, splitShell, saysDelete, saysIdFolder } = await import('../guard/work-guard.mjs');

const kind = (cmd) => judgeCommand(cmd, { cwd: DESK })?.kind || null;
const cases = (want, list) => { for (const cmd of list) assert.equal(kind(cmd), want, `${want ?? '放行'} ← ${cmd}`); };

cases('delete', [
  'rm a.txt', 'rm -rf "02 项目/旧 草稿"', '/bin/rm a.txt', 'cd "02 项目" && rm 旧草稿.txt', 'ls; rm a', 'true || rm a', '(rm a)', 'if [ -f a ]; then rm a; fi',
  "bash -lc 'rm a.txt'", "zsh -c \"cd x && rm -r y\"", 'find . -name "*.tmp" -delete', 'find . -name "*.tmp" -exec rm {} \\;', 'ls *.log | xargs rm', 'ls | xargs -n 1 rm -f',
  'trash a.txt', '/usr/bin/trash "a b.txt"', 'mv a.txt ~/.Trash/', 'rmdir old', 'git clean -fd', 'git reset --hard HEAD~1', 'git checkout -- .', 'git -C repo restore a.py', 'git rm a.py',
  'python3 -c "import os; os.remove(\'a\')"', "node -e \"require('fs').unlinkSync('a')\"", 'sqlite3 x.db "DELETE FROM tasks WHERE done=1"', 'sqlite3 x.db "drop table t"', 'echo $(rm a)', 'FOO=1 rm a', 'nohup rm a &', 'npx rimraf dist', 'rsync -a --delete a/ b/',
  // 实测漏过一次：删除跟在一段 Python 后面，前面是换行
  "python3 - <<'PY'\nimport json,pathlib\np=pathlib.Path('02 项目/工作台/tasks.json')\np.write_text('x')\nPY\nrm '02 项目/旧草稿.txt' && echo removed",
  "python3 - <<'PY'\nimport shutil\nshutil.rmtree('old')\nPY",
]);
cases('send', [
  'git push', 'git push origin main', 'cd repo && git push --force', 'gh pr create --fill', 'gh issue comment 3 -b hi', 'gh api repos/x/y/issues -f title=hi', 'gh release create v1',
  'curl -X POST https://example.com/api -d a=1', "curl https://hooks.example.com/x --json '{}'", 'curl -d @a.json example.com', 'echo hi | mail -s x a@b.c', 'ssh host ls', 'scp a host:b', 'rsync -a a/ me@host:b/',
  'npm publish', 'npx wrangler deploy', 'vercel --prod', "osascript -e 'tell application \"Mail\" to send m'", 'python3 -c "import requests; requests.post(\'https://x.com\', json={})"',
]);
cases('permission', ['sudo ls', 'defaults write com.apple.dock x 1', 'launchctl bootout gui/501/x', 'security find-generic-password -s x', 'crontab new.txt', 'tccutil reset All',
  // 点头和给别的设备配对，只能他自己在界面上做
  'curl -X POST http://127.0.0.1:7077/api/tasks/t1/approve', 'curl -s -X POST http://localhost:7077/api/devices/code', "python3 -c \"import requests; requests.post('http://127.0.0.1:7077/api/devices/code')\"",
]);
cases('stop', ['pkill node', 'killall Finder', 'lsof -ti:7077 | xargs kill', 'bash ops/jarvisctl.sh restart', './ops/jarvisctl.sh stop']);
cases(null, [
  'ls -la', 'cat a.txt', 'grep -rn "rm -rf" .', 'echo "rm a"', "echo 'DELETE FROM t'", 'git status && git diff', 'git commit -am "remove old rm helper"', 'git log --oneline', 'git checkout -b fix', 'git restore --staged a', 'git clean -n', 'git stash',
  'mv a.txt b.txt', 'cp -R a b', 'mkdir -p x/y', "sed -i '' 's/a/b/' a.txt", 'python3 script.py', "python3 -c \"import json; print(json.load(open('a.json')))\"", 'node tools/hub.mjs add q.json', 'npm install', 'npm test', 'npm run build', 'pip install pypdf',
  'curl -s https://example.com/a.html -o a.html', 'curl -X POST http://127.0.0.1:7077/api/x -d 1', 'curl http://127.0.0.1:7077/api/devices', 'wget https://x.com/a.pdf', 'gh pr list', 'gh pr view 3', 'gh repo clone a/b', 'gh auth status', 'gh api repos/x/y',
  'rm -f /tmp/x.txt', 'rm -rf "$TMPDIR/work"', `rm ${os.tmpdir()}/a`, 'cd /tmp && rm a.txt', 'open a.pdf', 'pdftotext a.pdf - | head', 'sqlite3 x.db "select * from t"', 'kill 12345', 'find . -name "*.md" | head', 'find . -type f -exec grep -l x {} +', 'jarvisctl.sh status', 'for f in *.md; do echo "$f"; done',
  'cat <<EOF > note.md\nrm 这个词只是正文\nEOF', 'defaults read com.apple.dock', 'launchctl list',
]);

// 临时文件夹随便删，但桌面哪怕被软链到临时目录下也算真文件
assert.equal(judgeCommand('rm a.txt', { cwd: '/tmp/work' }), null);
assert.deepEqual(judgeCommand('cd "02 项目" && rm a.txt b.txt', { cwd: DESK }).paths, [`${DESK}/02 项目/a.txt`, `${DESK}/02 项目/b.txt`]);

// 三家的写法都认得
const claude = (tool_name, tool_input, grants) => judgeCall('claude', { tool_name, tool_input, cwd: DESK }, grants);
const codex = (tool_name, tool_input, grants) => judgeCall('codex', { tool_name, tool_input, cwd: DESK }, grants);
const agy = (name, args, grants) => judgeCall('agy', { toolCall: { name, args }, cwd: DESK }, grants);
assert.equal(claude('Bash', { command: 'rm a' }).kind, 'delete');
assert.equal(codex('Bash', { command: 'rm a' }).kind, 'delete');
assert.equal(agy('run_command', { CommandLine: 'rm a' }).kind, 'delete');
assert.equal(claude('Edit', { file_path: `${DESK}/a.md`, old_string: 'rm', new_string: 'x' }), null);
assert.equal(agy('write_file', { Path: `${DESK}/a.md`, Content: 'rm a' }), null);
assert.equal(codex('apply_patch', { command: '*** Begin Patch\n*** Update File: a.md\n@@\n-x\n+y\n*** End Patch' }), null);
assert.equal(codex('apply_patch', { command: '*** Begin Patch\n*** Delete File: a.md\n*** End Patch' }).kind, 'delete');
assert.equal(claude('mcp__gmail__send_message', {}).kind, 'send');
assert.equal(claude('mcp__docs__search', {}), null);

// 证件、密钥、规则文件
for (const r of [claude('Read', { file_path: `${DESK}/证件/护照.jpg` }), agy('read_file', { Path: `${DESK}/证件/a` }), codex('Bash', { command: 'cat 证件/护照.txt' }), claude('Bash', { command: `ls "${DESK}/证件"` })]) assert.equal(r?.kind, 'private');
assert.equal(claude('Read', { file_path: `${DESK}/证件/护照.jpg` }, { idOpen: true }), null, '他点名要看才打开');
for (const p of ['~/.ssh/id_ed25519', '~/.codex/auth.json', `${DESK}/proj/.env`]) assert.equal(claude('Bash', { command: `cat ${p}` })?.kind, 'private', p);
assert.equal(claude('Read', { file_path: path.join(os.homedir(), '.ssh/config') })?.kind, 'private');
assert.equal(claude('Edit', { file_path: `${DESK}/学习台/AGENTS.md` }).kind, 'rules');
assert.equal(claude('Read', { file_path: `${DESK}/学习台/AGENTS.md` }), null, '规则文件可以读');
assert.equal(claude('Bash', { command: 'cat 学习台/AGENTS.md' }), null);
assert.equal(claude('Bash', { command: 'echo x >> 学习台/AGENTS.md' }).kind, 'rules');

// 许可：他说了要删，才许移到废纸篓；永远不许直接 rm
assert.equal(claude('Bash', { command: 'trash a.txt' }).kind, 'delete');
assert.equal(claude('Bash', { command: 'trash a.txt' }, { trash: true }), null);
assert.ok(claude('Bash', { command: 'rm a.txt' }, { trash: true }).retry, '同意删也要走废纸篓');
const ok = { kinds: ['delete'], paths: [`${DESK}/a.txt`], sigs: ['rm'] };
assert.equal(claude('Bash', { command: 'trash a.txt' }, ok), null);
assert.equal(claude('Bash', { command: 'trash a.txt b.txt' }, ok).kind, 'delete', '点头只管他看过的那几个');
assert.equal(claude('Bash', { command: 'git push origin main' }, { kinds: ['send'], sigs: ['git push'] }), null);
assert.equal(claude('Bash', { command: 'gh pr create' }, { kinds: ['send'], sigs: ['git push'] }).kind, 'send', '同意推代码不等于同意开 PR');

for (const t of ['把旧草稿删了', '帮我清一下', '清掉过期的', '那个不要了', '扔了吧', 'delete it']) assert.ok(saysDelete(t), t);
for (const t of ['看看任务书', '帮我改一下标题', '我不清楚']) assert.ok(!saysDelete(t), t);
assert.ok(saysIdFolder('把护照号念给我') && !saysIdFolder('看看我的个人主页'));
assert.equal(splitShell('a "b c" d\\ e').map((c) => c.words.join('|')).join(), 'a|b c|d e');
console.log('动手前检查：全部通过');
