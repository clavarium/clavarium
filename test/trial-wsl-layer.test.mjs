/* THE TRIAL BOX UNDER WSL 2 (#649). WSL starts its distribution with / mounted PRIVATE: a mount made later on
   the box (a conversation's work disk, loop-mounted by the host program) never reaches the VM manager's own
   mount namespace (multipass is a snap), whose sshfs server then hands the machine the bare directory under it
   -- /work owned by nobody, unwritable (runs of 20-12). Ubuntu itself boots with / shared; the box's WSL layer
   says it again, before snapd starts. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const DIR = new URL('../tools/trial-box/', import.meta.url);
const read = (p) => readFileSync(new URL(p, DIR), 'utf8');

test('the WSL layer makes / shared (recursively) before snapd and the VM manager start', () => {
    const unit = read('wsl/clavarium-shared-mounts.service');
    assert.match(unit, /^ExecStart=\/usr\/bin\/mount --make-rshared \/$/m);
    assert.match(unit, /^DefaultDependencies=no$/m);
    for (const before of ['snapd.service', 'snap.multipass.multipassd.service', 'clavarium.service']) {
        assert.match(unit, new RegExp(`^Before=.*\\b${before.replace(/\./g, '\\.')}\\b`, 'm'), before);
    }
    assert.match(unit, /^WantedBy=sysinit\.target$/m);
});

test('the box builder puts that unit in the .wsl, enabled', () => {
    const build = read('build-box.sh');
    assert.match(build, /cp "\$HERE\/wsl\/clavarium-shared-mounts\.service" "\$S\/etc\/systemd\/system\/"/);
    assert.match(build, /ln -sf \/etc\/systemd\/system\/clavarium-shared-mounts\.service "\$S\/etc\/systemd\/system\/sysinit\.target\.wants\/"/);
});
