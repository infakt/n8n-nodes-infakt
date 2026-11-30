// Tests never ship in the package, so the n8n Cloud runtime restrictions do not apply.
/* eslint-disable @n8n/community-nodes/no-restricted-globals, @n8n/community-nodes/no-restricted-imports */
import { readFileSync } from 'fs';
import { join } from 'path';

const root = join(__dirname, '..');
const en = readFileSync(join(root, 'README.md'), 'utf8');
const pl = readFileSync(join(root, 'docs', 'README.pl.md'), 'utf8');

const headings = (md: string) => md.split('\n').filter((l) => /^#{1,4}\s/.test(l)).length;

describe('bilingual README', () => {
	it('English README links to the Polish one', () => {
		expect(en).toContain('docs/README.pl.md');
	});

	it('Polish README links back to the English one', () => {
		expect(pl).toContain('../README.md');
	});

	it('Polish README is structurally complete (heading count >= English)', () => {
		expect(headings(pl)).toBeGreaterThanOrEqual(headings(en));
	});

	it('Polish README has real content, not a stub', () => {
		expect(pl.length).toBeGreaterThan(en.length * 0.7);
	});
});
