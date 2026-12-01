import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { writeFileAtomicSync } from './atomic-write.js';

let directory = '';

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-atomic-write-'));
});

afterEach(() => {
  fs.rmSync(directory, { recursive: true, force: true });
});

describe('writeFileAtomicSync', () => {
  test('writes content through a temporary file and leaves no debris', () => {
    const target = path.join(directory, 'nested', 'value.json');
    writeFileAtomicSync(target, '{"a":1}\n');
    expect(fs.readFileSync(target, 'utf8')).toBe('{"a":1}\n');
    expect(fs.readdirSync(path.dirname(target))).toEqual(['value.json']);
  });

  test('a new file is private and an existing mode is kept', () => {
    const fresh = path.join(directory, 'fresh.json');
    writeFileAtomicSync(fresh, '{}');
    expect(fs.statSync(fresh).mode & 0o777).toBe(0o600);

    const existing = path.join(directory, 'existing.json');
    fs.writeFileSync(existing, 'old');
    fs.chmodSync(existing, 0o640);
    writeFileAtomicSync(existing, 'new');
    expect(fs.statSync(existing).mode & 0o777).toBe(0o640);
    expect(fs.readFileSync(existing, 'utf8')).toBe('new');
  });

  test('an explicit mode applies to a new file', () => {
    const target = path.join(directory, 'explicit.json');
    writeFileAtomicSync(target, '{}', { mode: 0o640 });
    expect(fs.statSync(target).mode & 0o777).toBe(0o640);
  });

  test('writing through a symlink updates the target and keeps the link', () => {
    const target = path.join(directory, 'real.json');
    const link = path.join(directory, 'link.json');
    fs.writeFileSync(target, 'before');
    fs.symlinkSync('real.json', link);
    writeFileAtomicSync(link, 'after');
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(target, 'utf8')).toBe('after');
  });

  test('a dangling symlink creates its target instead of replacing the link', () => {
    const target = path.join(directory, 'nested', 'created.json');
    const link = path.join(directory, 'dangling.json');
    fs.symlinkSync(path.join('nested', 'created.json'), link);
    writeFileAtomicSync(link, 'created');
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(target, 'utf8')).toBe('created');
  });

  test('a symlink loop is refused without touching the link', () => {
    const first = path.join(directory, 'first.json');
    const second = path.join(directory, 'second.json');
    fs.symlinkSync('second.json', first);
    fs.symlinkSync('first.json', second);
    expect(() => writeFileAtomicSync(first, 'x')).toThrow(/symlink loop/);
    expect(fs.lstatSync(first).isSymbolicLink()).toBe(true);
  });

  test('a directory target is refused', () => {
    const target = path.join(directory, 'folder');
    fs.mkdirSync(target);
    expect(() => writeFileAtomicSync(target, 'x')).toThrow(/is a directory/);
  });
});
