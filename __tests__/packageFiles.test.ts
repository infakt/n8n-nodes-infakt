import pkg from '../package.json';

// n8n-node build copies static assets into dist, a local coverage/ report included, so
// publishing all of dist shipped coverage images (and tsconfig.tsbuildinfo). Only what n8n loads
// goes into the package.
describe('npm package contents', () => {
	it('lists only the directories n8n loads', () => {
		// dist/package.json: the compiled http.js reads the version for the User-Agent from it.
		expect(pkg.files).toEqual(['dist/credentials', 'dist/icons', 'dist/nodes', 'dist/package.json', 'NOTICE']);
	});

	it('covers every node and credential n8n is pointed at', () => {
		for (const path of [...pkg.n8n.nodes, ...pkg.n8n.credentials]) {
			expect(pkg.files.some((dir) => path.startsWith(`${dir}/`))).toBe(true);
		}
	});
});
