/* THE TRIAL BOX'S LAUNCHER (#649), what a double-click runs on Linux and on a Mac: it checks the computer
   BEFORE anything starts, and says plainly what is missing. Its checks read the machine through paths and
   values the test can point elsewhere (TRY_*), so every answer is tried here without a VM. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const LAUNCHER = new URL('../tools/trial-box/clavarium-try.sh', import.meta.url).pathname;

function check({ os = 'Linux', memMb = 16000, availMb = 12000, kvm = 'rw', nested = 'Y', arch = 'x86_64', hv = '', qemu = true, freeMb = 50000, state = 'state' } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'try-check-'));
    try {
        writeFileSync(join(dir, 'meminfo'), `MemTotal: ${memMb * 1024} kB\nMemAvailable: ${availMb * 1024} kB\n`);
        const kvmPath = join(dir, 'kvm');
        if (kvm) { writeFileSync(kvmPath, ''); spawnSync('chmod', [kvm === 'rw' ? '0666' : '0000', kvmPath]); }
        writeFileSync(join(dir, 'nested'), `${nested}\n`);
        const qemuPath = join(dir, 'qemu'); writeFileSync(qemuPath, '#!/bin/sh\n'); spawnSync('chmod', ['0755', qemuPath]);
        mkdirSync(join(dir, 'state'));
        const env = {
            PATH: process.env.PATH, HOME: dir,
            TRY_OS: os, TRY_ARCH: arch, TRY_MEMINFO: join(dir, 'meminfo'), TRY_KVM: kvmPath, TRY_NESTED: join(dir, 'nested'),
            TRY_HV: hv, TRY_FREE_MB: String(freeMb), QEMU: qemu ? qemuPath : join(dir, 'no-qemu'),
            ...(os === 'Darwin' ? { TRY_MEM_BYTES: String(memMb * 1024 * 1024), TRY_AVAIL_MB: String(availMb) } : {}),
        };
        const r = spawnSync('bash', [LAUNCHER, '--check', '--state', state.startsWith('/') ? state : join(dir, state)], { env, encoding: 'utf8' });
        return { code: r.status, out: r.stdout + r.stderr };
    } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('a Linux PC with 16 GB, KVM and nesting: ready, conversations included', () => {
    const r = check();
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /ready/i);
    assert.doesNotMatch(r.out, /conversations could not/i);
});

test('each missing need is said, all at once, and nothing starts', () => {
    const r = check({ memMb: 4000, availMb: 1000, kvm: '', freeMb: 2000, qemu: false });
    assert.equal(r.code, 2, r.out);
    assert.match(r.out, /needs 8 GB/);
    assert.match(r.out, /close some programs/i);
    assert.match(r.out, /BIOS|UEFI/);
    assert.match(r.out, /Disk/);
    assert.match(r.out, /QEMU/);
});

test('KVM there but not allowed to this account: the group to join is said', () => {
    const r = check({ kvm: 'none' });
    if (process.getuid?.() === 0) return;   /* root reads a 0000 file all the same */
    assert.equal(r.code, 2, r.out);
    assert.match(r.out, /group kvm/);
});

test('no nesting: the box starts, and the page is told conversations will not', () => {
    const r = check({ nested: 'N' });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /conversations could not start/i);
});

test('a Mac on Apple silicon: the x86 box runs emulated, slowly, and it says so', () => {
    const r = check({ os: 'Darwin', arch: 'arm64', hv: '1' });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /emulat/i);
    assert.match(r.out, /conversations could not start/i);
});

test('an Intel Mac with its hypervisor: accelerated (hvf), conversations still not promised', () => {
    const r = check({ os: 'Darwin', arch: 'x86_64', hv: '1' });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /hvf/);
    assert.doesNotMatch(r.out, /emulat/i);
});

test('a folder for the box that cannot be made is said as such, never as a full disk (19-12, a CI run said "0 GB free")', () => {
    const r = check({ state: '/proc/no-box-here/state' });
    assert.equal(r.code, 2, r.out);
    assert.match(r.out, /cannot be written/);
    assert.doesNotMatch(r.out, /Disk:/);
});

test('the memory floor is 8 GB for a person; a test machine may lower it (MIN_RAM_MB: the Mac runner has 7 GB)', () => {
    assert.match(check({ memMb: 7000 }).out, /needs 8 GB/);
    const dir = mkdtempSync(join(tmpdir(), 'try-floor-'));
    try {
        writeFileSync(join(dir, 'meminfo'), 'MemTotal: 7168000 kB\nMemAvailable: 6000000 kB\n');
        writeFileSync(join(dir, 'kvm'), ''); spawnSync('chmod', ['0666', join(dir, 'kvm')]);
        writeFileSync(join(dir, 'nested'), 'Y\n');
        const r = spawnSync('bash', [LAUNCHER, '--check', '--state', join(dir, 'state')], { encoding: 'utf8', env: {
            PATH: process.env.PATH, HOME: dir, TRY_OS: 'Linux', TRY_ARCH: 'x86_64', TRY_MEMINFO: join(dir, 'meminfo'), TRY_KVM: join(dir, 'kvm'),
            TRY_NESTED: join(dir, 'nested'), TRY_FREE_MB: '50000', QEMU: '/bin/true', MIN_RAM_MB: '6000' } });
        assert.equal(r.status, 0, r.stdout + r.stderr);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Clavarium.command (the Mac double-click) keeps the paths it is given as they were meant: relative to where it was run', () => {
    const dir = mkdtempSync(join(tmpdir(), 'try-command-'));
    try {
        writeFileSync(join(dir, 'meminfo'), 'MemTotal: 16000000 kB\nMemAvailable: 12000000 kB\n');
        writeFileSync(join(dir, 'kvm'), ''); spawnSync('chmod', ['0666', join(dir, 'kvm')]);
        writeFileSync(join(dir, 'nested'), 'Y\n');
        const command = process.env.TRY_COMMAND ?? new URL('../tools/trial-box/Clavarium.command', import.meta.url).pathname;
        const r = spawnSync('bash', [command, '--check', '--state', 'my-state'], { cwd: dir, encoding: 'utf8', env: {
            PATH: process.env.PATH, HOME: dir, TRY_OS: 'Linux', TRY_ARCH: 'x86_64', TRY_MEMINFO: join(dir, 'meminfo'), TRY_KVM: join(dir, 'kvm'),
            TRY_NESTED: join(dir, 'nested'), TRY_FREE_MB: '50000', QEMU: '/bin/true' } });
        assert.equal(r.status, 0, r.stdout + r.stderr);
        assert.ok(spawnSync('test', ['-d', join(dir, 'my-state')]).status === 0, 'the state folder is where it was run');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});
