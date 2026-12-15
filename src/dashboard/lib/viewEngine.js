'use strict';

const ejs = require('ejs');

/**
 * The `.ejs` engine, registered with `app.engine` so the template cache
 * follows Express's `view cache` setting.
 *
 * ejs 7 reads that setting only from the `settings` local, which Express
 * fills with `app.settings`. The guild settings routes pass their own
 * `settings` local (the guild's config, which every panel template reads),
 * replacing Express's. ejs 6 still enabled the cache because it also read
 * Express's `cache` render option, but ejs 7 does not. So the settings page
 * and every panel fragment were recompiled on every request in production.
 *
 * Passing the options explicitly makes ejs ignore the data's `settings`
 * entirely. Production (where Express turns `view cache` on) caches compiled
 * templates, and development still reloads them from disk.
 */
function ejsEngine(app) {
    return (file, data, callback) => ejs.renderFile(
        file,
        data,
        { cache: app.enabled('view cache'), views: app.get('views') },
        callback
    );
}

module.exports = { ejsEngine };
