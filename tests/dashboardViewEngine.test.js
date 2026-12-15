const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const ejs = require('ejs');
const request = require('supertest');
const { ejsEngine } = require('../src/dashboard/lib/viewEngine');

// The guild settings routes render with a `settings` local of their own, which
// hides Express's app settings from ejs. These tests render through a real
// Express app with exactly that local and check the compiled template is (or
// is not) reused, by rewriting the file between two requests.
describe('dashboard view engine', () => {
    let dir;

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clawdia-views-'));
        fs.writeFileSync(path.join(dir, 'page.ejs'), 'first <%= settings.name %>');
        ejs.clearCache();
    });

    afterEach(() => {
        fs.rmSync(dir, { recursive: true, force: true });
        ejs.clearCache();
    });

    function appWith(viewCache) {
        const app = express();
        app.engine('ejs', ejsEngine(app));
        app.set('view engine', 'ejs');
        app.set('views', dir);
        app.set('view cache', viewCache);
        app.get('/', (req, res) => res.render('page', { settings: { name: 'guild' } }));
        return app;
    }

    it('reuses the compiled template when view cache is on, despite a `settings` local', async () => {
        const app = appWith(true);
        expect((await request(app).get('/')).text).toBe('first guild');
        fs.writeFileSync(path.join(dir, 'page.ejs'), 'second <%= settings.name %>');
        expect((await request(app).get('/')).text).toBe('first guild');
    });

    it('reloads the template from disk when view cache is off', async () => {
        const app = appWith(false);
        expect((await request(app).get('/')).text).toBe('first guild');
        fs.writeFileSync(path.join(dir, 'page.ejs'), 'second <%= settings.name %>');
        expect((await request(app).get('/')).text).toBe('second guild');
    });
});
