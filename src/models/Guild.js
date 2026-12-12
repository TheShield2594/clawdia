const { Schema, model } = require('mongoose');
const { encryptSecret, guildSecretBinding } = require('../config/secretBox');
const { VOICE_REPLY_MODES } = require('../config/aiVoice');
const { IMAGE_SERVICES } = require('../config/aiImages');

/**
 * The guild a setter is writing for. `this` is the Guild document on a save,
 * and the Query on an update — where the guild is whatever the filter names.
 */
function guildIdOf(ctx) {
    if (!ctx) return null;
    const id = typeof ctx.getFilter === 'function'
        ? ctx.getFilter()?.guildId
        : (typeof ctx.get === 'function' ? ctx.get('guildId') : ctx.guildId);
    return typeof id === 'string' && id ? id : null;
}

/**
 * A setter that seals a provider key to this guild and path (#1152), so a
 * sealed key copied into another guild's document will not open there. A write
 * that cannot name its guild falls back to the unbound format rather than
 * failing; migration 029 binds anything left that way.
 */
function sealedToGuild(path) {
    return function seal(value) {
        return encryptSecret(value, guildSecretBinding(guildIdOf(this), path));
    };
}

function distinctProfileIds(profiles) {
    if (!Array.isArray(profiles)) return true;

    const seen = new Set();
    for (const profile of profiles) {
        if (!profile || !profile.profileId) continue;
        if (seen.has(profile.profileId)) return false;
        seen.add(profile.profileId);
    }

    return true;
}

function distinctMcpServerNames(servers) {
    if (!Array.isArray(servers)) return true;

    const seen = new Set();
    for (const server of servers) {
        if (!server || !server.name) continue;
        if (seen.has(server.name)) return false;
        seen.add(server.name);
    }

    return true;
}

function distinctLadderThresholds(ladder) {
    if (!Array.isArray(ladder)) return true;

    const seen = new Set();
    for (const step of ladder) {
        if (!step || step.threshold == null) continue;
        if (seen.has(step.threshold)) return false;
        seen.add(step.threshold);
    }

    return true;
}

const guildSchema = new Schema({
    guildId: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    
    prefix: { type: String, default: '!' },
    
    welcome: {
        enabled: { type: Boolean, default: false },
        channelId: { type: String, default: null },
        message: { type: String, default: 'Welcome {user} to {server}!', maxlength: 4000 },
        cardEnabled: { type: Boolean, default: true },
        dmEnabled: { type: Boolean, default: false },
        dmMessage: { type: String, default: 'Welcome to {server}! We\'re glad to have you here.', maxlength: 4000 }
    },
    
    farewell: {
        enabled: { type: Boolean, default: false },
        channelId: { type: String, default: null },
        message: { type: String, default: 'Goodbye {user}!', maxlength: 4000 }
    },

    birthdays: {
        enabled: { type: Boolean, default: false },
        channelId: { type: String, default: null },
        wishingHourUtc: { type: Number, default: 9, min: 0, max: 23 },
        roleId: { type: String, default: null },
        // The wish text — now the embed *description* when useEmbed is on. A line
        // containing only `---` separates it into several variants; one is picked
        // at random each birthday so the same person is not greeted identically
        // year after year. Up to 4000 so a few variants fit (a single variant is
        // still well under Discord's 4096 description cap).
        message: { type: String, default: "🎂 It's your special day, {user}! Wishing you a fantastic birthday filled with joy, laughter and cake. Have an amazing one! 🥳\n---\n🎉 Happy Birthday, {username}! 🎈 Hope your day is every bit as wonderful as you are.\n---\n🥳 Another trip around the sun for {user}! 🎂 May this year bring you everything you wish for — Happy Birthday!", maxlength: 4000 },

        // ── Embed presentation (#birthday-embed) ────────────────────────────
        // A birthday should not look like every other bot line. Off falls back to
        // the old plain-text wish; on (the default) renders a celebratory embed
        // with the member's avatar, a festive colour and optional banner art.
        useEmbed:   { type: Boolean, default: true },
        // Accepts `#rrggbb` (with or without the hash). Gold by default —
        // COLORS.PRIZE, the codebase's "moment worth celebrating" colour.
        embedColor: { type: String, default: '#ffd700', maxlength: 7 },
        // Embed title, author line and footer — each a template with the same
        // variables as the message ({user}, {username}, {age}, {age_ordinal},
        // {server}). Empty author/footer text hides that element.
        title:      { type: String, default: '🎉 Happy Birthday, {username}!', maxlength: 256 },
        authorText: { type: String, default: '🎂 Birthday Celebration', maxlength: 256 },
        footerText: { type: String, default: '{server}', maxlength: 2048 },
        // Optional image URLs. Left empty, the author/footer icons fall back to
        // the bundled birthday art and the guild icon respectively (see
        // utils/birthdayFlair), and no banner is shown unless one is set here.
        authorIcon: { type: String, default: null, maxlength: 1024 },
        footerIcon: { type: String, default: null, maxlength: 1024 },
        image:      { type: String, default: null, maxlength: 1024 },
        // The member's avatar as the embed thumbnail — the strongest "this is
        // about me" signal — and the bot piling 🎉🎂 onto its own message so
        // members can join in with one tap.
        showAvatar: { type: Boolean, default: true },
        reactions:  { type: Boolean, default: true }
    },
    
    moderation: {
        enabled: { type: Boolean, default: true },
        logChannelId: { type: String, default: null },
        muteRoleId: { type: String, default: null },
        autoModEnabled: { type: Boolean, default: false },
        immunityRoleIds: [{ type: String }],
        // Channels (or whole categories) the filters skip entirely -- the
        // bot-command channel, a memes channel where caps are the point.
        exemptChannelIds: [{ type: String }],
        // Re-run the filters when a message is edited. Off, this is a hole
        // anyone can walk through: post something harmless, edit in the link.
        scanEdits: { type: Boolean, default: true },
        spamProtection: { type: Boolean, default: false },
        spamThreshold: { type: Number, default: 5 },
        spamWindow: { type: Number, default: 5 },
        inviteFilter: { type: Boolean, default: false },
        // Invite codes, or the ids of servers those invites point at. Both are
        // accepted because the dashboard asks for one and a link carries the
        // other.
        inviteAllowlist: [{ type: String }],
        // An invite back to this server is not the thing an invite filter is
        // for, so it is allowed unless a guild says otherwise.
        allowOwnServerInvites: { type: Boolean, default: true },
        linkFilter: { type: Boolean, default: false },
        linkAllowlist: [{ type: String }],
        profanityFilter: { type: Boolean, default: false },
        customBadWords: [{ type: String }],
        // Words struck out of the built-in list. It bundles slurs with mild
        // profanity and with words that are also names ("dick"), and until this
        // existed the list could only be added to.
        profanityAllowlist: [{ type: String }],
        repeatedTextFilter: { type: Boolean, default: false },
        excessiveCapsFilter: { type: Boolean, default: false },
        capsThresholdPercent: { type: Number, default: 70 },
        excessiveEmojisFilter: { type: Boolean, default: false },
        emojiThreshold: { type: Number, default: 8 },
        zalgoFilter: { type: Boolean, default: false },
        excessiveMentionsFilter: { type: Boolean, default: false },
        mentionThreshold: { type: Number, default: 5 },
        everyoneMentionFilter: { type: Boolean, default: false },
        warnThreshold: { type: Number, default: 3 },
        kickThreshold: { type: Number, default: 5 },
        banThreshold: { type: Number, default: 0 },
        behaviorScoreMuteAt: { type: Number, default: 10, min: 0 },
        behaviorScoreKickAt: { type: Number, default: 20, min: 0 },
        behaviorScoreBanAt: { type: Number, default: 30, min: 0 },
        behaviorScoreDecayDays: { type: Number, default: 7, min: 1 },
        appealsEnabled: { type: Boolean, default: false },
        appealChannelId: { type: String, default: null },
        // An AI second opinion on filter trips (#1017). When a filter deletes a
        // message and files a case, the bot asks the guild's configured provider
        // whether it reads as a genuine violation of the named rule or a false
        // positive, and attaches the one-line answer to the case. Off by default
        // even when AI is on — the same "off even when AI is on" reasoning as
        // event commentary: it is an AI call nobody typed, spending the guild's
        // own budget. It only does anything when a provider is configured, and a
        // provider outage or a budget refusal costs the case its review, never
        // the case itself.
        aiReviewEnabled: { type: Boolean, default: false },
        // When the review calls a trip a false positive, do not add to the
        // member's behaviour score for it, so one wrong filter cannot walk them
        // up the escalation ladder. Off by default: the review is advisory, and a
        // guild opts in to letting it hold the score back.
        aiReviewSkipScoreOnFalsePositive: { type: Boolean, default: false },
        // Screen the bot's own outbound AI replies before they are posted
        // (#1043). The mention-neutralisation on every send stops model text from
        // pinging @everyone, but it is not content moderation, and the automod
        // word list reads members' messages, not the bot's output. With this on,
        // each reply is passed to OpenAI's free omni-moderation endpoint (when any
        // OpenAI key is present) or to the guild's own provider with one fixed
        // "does this violate the policy" prompt; a flagged reply is replaced with
        // a short "withheld" notice. Off by default even when AI is on — the same
        // "off even when AI is on" reasoning as event commentary and AI review —
        // and fail-open: a moderation outage or budget refusal posts the reply
        // rather than losing it. See services/aiOutputModerationService.
        aiOutputModeration: { type: Boolean, default: false },
        escalation: {
            enabled: { type: Boolean, default: true },
            ladder: {
                type: [{
                    threshold:       { type: Number, required: true, min: 1 },
                    action:          { type: String, enum: ['mute', 'kick', 'ban', 'tempban'], required: true },
                    durationMinutes: { type: Number, default: null, min: 1, max: 40320 },
                    dmUser:          { type: Boolean, default: true },
                    reason:          { type: String, default: 'Automatic escalation: {count} warnings reached' }
                }],
                default: () => [
                    { threshold: 3,  action: 'mute',    durationMinutes: 10,   dmUser: true, reason: 'Automatic escalation: {count} warnings reached' },
                    { threshold: 5,  action: 'mute',    durationMinutes: 60,   dmUser: true, reason: 'Automatic escalation: {count} warnings reached' },
                    { threshold: 7,  action: 'kick',    durationMinutes: null, dmUser: true, reason: 'Automatic escalation: {count} warnings reached' },
                    { threshold: 10, action: 'ban',     durationMinutes: null, dmUser: true, reason: 'Automatic escalation: {count} warnings reached' }
                ],
                validate: {
                    validator: distinctLadderThresholds,
                    message: 'escalation.ladder contains duplicate threshold values.'
                }
            }
        }
    },
    
    leveling: {
        enabled: { type: Boolean, default: true },
        announceChannel: { type: String, default: null },
        announceInChannel: { type: Boolean, default: true },
        xpRate: { type: Number, default: 1.0 },
        levelUpMessage: { type: String, default: 'Congratulations {user}! You reached level {level}!' },
        rewardsEnabled: { type: Boolean, default: true },
        noXpRoleIds: [{ type: String }],
        noXpChannelIds: [{ type: String }],
        rewardChannelId: { type: String, default: null },
        voiceXpEnabled: { type: Boolean, default: false },
        voiceXpRate: { type: Number, default: 1.0 },
        disableLevelUpAnnounce: { type: Boolean, default: false },
        maxLevel: { type: Number, default: null, min: 1, max: 9999 },
        xpBoostEvent: {
            multiplier: { type: Number, default: null, min: 1.1, max: 10 },
            startTime:  { type: Date,   default: null },
            endTime:    { type: Date,   default: null }
        }
    },
    
    serverBoost: {
        type:        { type: String, enum: ['coin', 'xp', null], default: null },
        multiplier:  { type: Number, default: 1.5, min: 1.0, max: 10.0 },
        expiresAt:   { type: Date,   default: null },
        activatedBy: { type: String, default: null }
    },

    economy: {
        enabled: { type: Boolean, default: true },
        currency: { type: String, default: '💰' },
        dailyAmount: { type: Number, default: 2500 },
        workMin: { type: Number, default: 50 },
        workMax: { type: Number, default: 150 },
        shopEnabled: { type: Boolean, default: true },
        gamesEnabled: { type: Boolean, default: true },
        // Ambient chat events (coin drops, supply crates, flash trivia) — see
        // src/services/chatEventService.js, which reads all of these.
        chatEventsEnabled: { type: Boolean, default: true },
        // How often they fire: a preset over the message count, cooldown and
        // per-message chance (FREQUENCY_PRESETS in chatEventService).
        chatEventFrequency: { type: String, enum: ['low', 'normal', 'high'], default: 'normal' },
        // When set, every event posts here, whichever channel the chat that
        // earned it was in. Null posts in the channel the chat happened in.
        chatEventChannelId: { type: String, default: null },
        // Chat here never counts toward an event, and no event lands here.
        // A thread inherits its parent channel's exclusion.
        chatEventExcludedChannelIds: { type: [String], default: [] },
        // Per-kind switches. With all three off, nothing fires.
        chatEventAirdropsEnabled: { type: Boolean, default: true },
        chatEventCratesEnabled:   { type: Boolean, default: true },
        chatEventTriviaEnabled:   { type: Boolean, default: true },
        // `coinflipEnabled`/`rollEnabled` were removed in #1019 when the two
        // wagering games folded into the casino as `/casino coinflip` and
        // `/casino dice`; `casinoEnabled` is the switch for both now. Migration
        // 023 drops the stored fields. `blackjackEnabled` went the same way in
        // #1020 — blackjack was a standalone command before the casino existed
        // and kept a toggle no other casino game has; `casinoEnabled` gates it
        // now and migration 024 drops the stored field.
        jobsEnabled: { type: Boolean, default: true },
        robEnabled: { type: Boolean, default: true },
        robMinWallet: { type: Number, default: 100, min: 0 },
        robFailFineRate: { type: Number, default: 0.2, min: 0, max: 1 },
        duelEnabled: { type: Boolean, default: true },
        duelMaxBet: { type: Number, default: 10000, min: 1 },
        // Coins paid to the Pet of the Week winner (0 disables the payout).
        potwReward: { type: Number, default: 5000, min: 0 },
        casinoEnabled: { type: Boolean, default: true },
        crimeEnabled: { type: Boolean, default: true },
        quizEnabled: { type: Boolean, default: true },
        // max: 0.5 ensures winnerPayout >= amount so netGain is never negative
        duelHouseCut: { type: Number, default: 0.05, min: 0, max: 0.5 },
        betConfirmThreshold: { type: Number, default: 10000, min: 0 },
        casinoMaxBet: { type: Number, default: 0, min: 0 },

        // ── /gift limits ─────────────────────────────────────────────────────
        // All four were hardcoded constants in commands/economy/gift.js. They
        // are the anti-funnel budget — how much value one account can hand to
        // another in a day — and what the right number is depends entirely on
        // how fast a given server's economy runs, which is exactly the sort of
        // thing every other economy dial here is already configurable for.
        //
        // 0 means unlimited on all four, matching betConfirmThreshold's
        // convention for "turn this off".
        giftCoinCapDaily:             { type: Number, default: 10_000,  min: 0 },
        // Higher than the outgoing cap because several friends can legitimately
        // gift one person, but low enough to bound a farm of alts.
        giftCoinReceiveCapDaily:      { type: Number, default: 25_000,  min: 0 },
        // Items were capped by nothing at all, which made "buy an item, gift the
        // item, sell it on the market" the coin cap with one extra step. Valued
        // at the guild's own shop price (or the relic payout / forge cost), so a
        // server that discounted an item is judged against what it charges.
        // The default clears every standard and prestige item and stops at the
        // endgame cosmetics, which are personal trophies rather than presents.
        giftItemValueCapDaily:        { type: Number, default: 250_000, min: 0 },
        giftItemValueReceiveCapDaily: { type: Number, default: 500_000, min: 0 },
        // Coin gifts at or above this ask the sender to confirm first. A gift is
        // irreversible and there is no undo, which is the same reason
        // betConfirmThreshold exists for wagers.
        giftConfirmThreshold:         { type: Number, default: 5_000,   min: 0 },
        announcementChannelId: { type: String, default: null },
        announceRareDrops: { type: Boolean, default: true },
        announceStreakMilestones: { type: Boolean, default: true }
    },

    slots: {
        // Retired. Slots used to run a second jackpot pool of its own alongside
        // casinoJackpot below, so `/casino jackpot` and the slots embed showed two
        // different totals under the same "Jackpot Pool" label. Triple Wild now
        // claims the shared progressive pool, and the winner is recorded in
        // casinoJackpot.lastWinner*.
        //
        // These stay declared, without defaults, so that migration
        // 017_merge_slots_jackpot_pool can still see them on documents written before
        // the merge. A guild created after it never gets the fields at all. Do not
        // read or write them.
        jackpotPool:       { type: Number },
        lastJackpotWinner: { type: String },
        lastJackpotAmount: { type: Number },
        lastJackpotAt:     { type: Date },

        announceJackpot:   { type: Boolean, default: true },
        jackpotPingHere:   { type: Boolean, default: false },
        jackpotChannelId:  { type: String,  default: null },
    },

    casinoStats: {
        rouletteHistory: [{ type: Number }],
        crashHistory:    [{ type: Number }],
    },

    fishingWorldRecords: [{
        fish:     { type: String },
        weight:   { type: Number },
        userId:   { type: String },
        username: { type: String },
        date:     { type: Date },
        // The weight table the record was weighed on (fishData.FISH_WEIGHT_SCALE).
        scale:    { type: Number },
    }],

    // Progressive jackpot pool fed by all casino bets
    casinoJackpot: {
        pool:                 { type: Number,  default: 10000 },
        betsCount:            { type: Number,  default: 0 },     // total eligible bets since last drop
        seedAmount:           { type: Number,  default: 10000 },
        contributionRate:     { type: Number,  default: 0.005 }, // 0.5%
        announceChannelId:    { type: String,  default: null },
        lastWinnerId:         { type: String,  default: null },
        lastWinnerName:       { type: String,  default: null },
        lastWonAmount:        { type: Number,  default: null },
        lastWonAt:            { type: Date,    default: null },
        claimToken:           { type: String,  default: null },
        // The payout key of a claim that has not been settled yet, and the only
        // thing that says a pot was taken out of the pool and never reached its
        // winner (#873). Set by the claim, cleared once the credit lands, and
        // the key every retry of that credit is guarded by — so the live
        // attempt, the restart reconciler and `payouts:replay` can all try the
        // same pot and pay it once between them. `null` means nothing is
        // outstanding; the three lastWinner* fields above are display state and
        // stay set after a win is paid.
        pendingPayoutKey:     { type: String,  default: null },
    },

    rssFeeds: [{
        url: { type: String, required: true },
        channelId: { type: String, required: true },
        lastPublished: { type: Date, default: null },
        // Hashed keys (guid, else link) of the items this subscription has
        // already handled — see rssService.itemKey. Deliberately no default:
        // a subscription saved before this field existed is told apart by its
        // absence and migrated on its next sweep rather than reading its whole
        // feed as unseen.
        seenIds: { type: [String], default: undefined },
        // What the dashboard shows for the subscription. `title` is the feed's
        // own name; `lastError` and `failingSince` are set by the poller while
        // the feed is failing and cleared by its next good fetch, so a feed
        // that stopped working says so where an admin will see it.
        title: { type: String, default: null },
        lastPostedAt: { type: Date, default: null },
        lastError: { type: String, default: null },
        failingSince: { type: Date, default: null },
        // Per-subscription delivery options, set from the dashboard. An item
        // posts only if it matches one of `includeKeywords` (when there are
        // any) and none of `excludeKeywords`; `mentionRoleId` is pinged and
        // `messageTemplate` rendered as the message text above the embed.
        includeKeywords: { type: [String], default: undefined },
        excludeKeywords: { type: [String], default: undefined },
        mentionRoleId: { type: String, default: null },
        messageTemplate: { type: String, default: null }
    }],

    // Social-media notifications (YouTube, Reddit, X, Instagram, TikTok). Each
    // entry stores the resolved feed URL that socialProviders derived from what
    // the admin pasted, so the poller's fetch path is identical to RSS. `ref` is
    // the human display form (the @handle or r/subreddit) and `platform` selects
    // the embed styling and the "new video / new post" wording.
    socialFeeds: [{
        platform: { type: String, required: true },
        ref: { type: String, required: true },
        feedUrl: { type: String, required: true },
        channelId: { type: String, required: true },
        lastPublished: { type: Date, default: null }
    }],

    dailyNews: {
        enabled: { type: Boolean, default: false },
        channelId: { type: String, default: null },
        time: { type: String, default: '09:00' },
        feeds: [{ type: String }],
        title: { type: String, default: '📰 Daily News Digest' },
        maxItemsPerFeed: { type: Number, default: 3 },
        timezone: { type: String, default: 'UTC' },
        // When the scheduled daily send last claimed its slot. The scheduler
        // scans for "configured time has passed and lastSentAt is stale"
        // rather than firing on minute equality, so a restart or slow tick
        // does not silently skip the day (#824).
        lastSentAt: { type: Date, default: null },
        sentLinks: [{
            link: { type: String, required: true },
            sentAt: { type: Date, required: true }
        }]
    },

    dailyNewsProfiles: {
        type: [{
            profileId: { type: String, required: true },
            name: { type: String, default: '' },
            enabled: { type: Boolean, default: false },
            channelId: { type: String, default: null },
            time: { type: String, default: '09:00' },
            timezone: { type: String, default: null },
            feeds: [{ type: String }],
            title: { type: String, default: '📰 Daily News Digest' },
            maxItemsPerFeed: { type: Number, default: 3 },
            lastSentAt: { type: Date, default: null },
            sentLinks: [{
                link: { type: String, required: true },
                sentAt: { type: Date, required: true }
            }]
        }],
        validate: {
            validator: distinctProfileIds,
            message: 'dailyNewsProfiles contains duplicate profileId values.'
        }
    },
    
    ai: {
        enabled: { type: Boolean, default: false },
        provider: {
            type: String,
            enum: ['openai', 'gemini', 'anthropic', 'ollama', 'openrouter'],
            default: 'openai'
        },
        model: { type: String, default: null },
        // Live provider credentials, encrypted at rest when the operator has
        // configured SECRET_ENCRYPTION_KEY (#564), and sealed to this guild and
        // field (#1152). The setter is on the schema
        // rather than at the dashboard route so it cannot be skipped by a write
        // site added later; the matching read is decryptSecret() in each
        // provider's resolveAuth, because these documents reach the AI path as
        // plain objects via toObject(), which does not run getters.
        openaiKey: { type: String, default: null, set: sealedToGuild('ai.openaiKey') },
        geminiKey: { type: String, default: null, set: sealedToGuild('ai.geminiKey') },
        anthropicKey: { type: String, default: null, set: sealedToGuild('ai.anthropicKey') },
        openrouterKey: { type: String, default: null, set: sealedToGuild('ai.openrouterKey') },
        // Higgsfield's key ID and secret as `ID:SECRET`, for images only
        // (services/ai/images.js). Sealed like the provider keys above.
        higgsfieldKey: { type: String, default: null, set: sealedToGuild('ai.higgsfieldKey') },
        ollamaBaseUrl: { type: String, default: 'http://localhost:11434' },
        channelId: { type: String, default: null },
        systemPrompt: { type: String, default: 'You are a helpful Discord bot assistant.' },
        temperature: { type: Number, default: 0.7, min: 0, max: 2 },
        maxTokens: { type: Number, default: 1024, min: 32, max: 8192 },
        maxHistory: { type: Number, default: 20, min: 0, max: 100 },
        // What this model's context window actually is, when the name cannot
        // say (#840). A self-hosted Ollama serves whatever `num_ctx` the
        // operator loaded the model with, and the table in services/ai/budget.js
        // has to assume the server's small default. Null means "use the table";
        // the bounds are what a token budget can sensibly mean.
        contextTokens: { type: Number, default: null, min: 1024, max: 2000000 },
        // A second, meaning-based retrieval tier over the guild's knowledge base
        // (#1042). The keyword scorer misses a question that shares no word with
        // an entry — "I'm skint, what now" never reaches a `daily` entry unless
        // someone hand-added the synonym — so with this on, entries are embedded
        // when written and the nearest few by cosine are unioned with the keyword
        // hits before the prompt is assembled. Off by default: the local model is
        // a few hundred MB to download on first use, so an operator who does not
        // want it pays nothing. `provider` defaults to a local on-device model
        // so no new key is required — it needs the `@xenova/transformers`
        // package, which is not bundled, so the operator installs it to switch
        // the local option on; a guild that already has an OpenAI or Gemini key
        // can point it at that provider's embeddings instead. Only the KB uses
        // this — the game tables and command reference stay keyword-scored, since
        // they are fixed, small, and want exact numbers behind an author-curated
        // synonym map.
        semanticRetrieval: {
            enabled: { type: Boolean, default: false },
            provider: {
                type: String,
                enum: ['local', 'openai', 'gemini'],
                default: 'local'
            },
            localModel: { type: String, default: 'Xenova/all-MiniLM-L6-v2' }
        },
        streaming: { type: Boolean, default: true },
        rateLimitPerUser: { type: Number, default: 20 },
        rateLimitPerChannel: { type: Number, default: 0 },
        rateLimitWindowMin: { type: Number, default: 10 },
        // A ceiling on what this guild may spend in a calendar month, read back
        // from the AIUsage ledger at the same chokepoint the sliding windows are
        // applied (#831). The per-user and per-channel windows bound one person;
        // neither bounds a server in aggregate, and neither applies at all to
        // the scheduled runs, which have nobody to attribute them to.
        //
        // Both are optional and 0 means unbounded — an operator who thinks in
        // dollars sets one, an operator who thinks in tokens sets the other, and
        // either one reaching its limit refuses. Cost is estimated from the
        // provider pricing tables, so a model with no pricing row counts toward
        // the token ceiling and not the cost one.
        monthlyTokenLimit: { type: Number, default: 0, min: 0 },
        monthlyCostLimit: { type: Number, default: 0, min: 0 },
        // Colour commentary on the things the scheduler resolves — wars,
        // seasons, the weekly champions (#836). Off by default even when the
        // rest of AI is on: every other AI call in the bot answers somebody who
        // asked for it, and this one spends the guild's budget on an event
        // nobody typed. A server that wants its war announcements narrated says
        // so; the announcements are unchanged for everyone else.
        eventCommentary: { type: Boolean, default: false },
        // Remote MCP servers this guild has connected in the dashboard. Merged
        // with the operator-wide config file at request time; a name defined in
        // both places resolves to the guild's entry. Whichever provider the
        // guild picked uses them: Anthropic's API takes the servers directly,
        // and for the rest the bot is the MCP client (src/services/ai/mcp/).
        mcpServers: {
            type: [{
                name:               { type: String, required: true },
                url:                { type: String, required: true },
                enabled:            { type: Boolean, default: true },
                // Encrypted at rest through src/config/secretBox.js, like the
                // provider keys and the OAuth grant below (#1146) — this is a
                // GitHub PAT or a mailbox's API key as often as not. Opened in
                // normalizeServer (src/config/mcpServers.js), the one reader.
                // Never rendered back to the dashboard: the UI shows whether a
                // token exists, never what it is.
                authorizationToken: { type: String, default: null, set: encryptSecret },
                // Empty allowedTools means "every tool"; anything in
                // blockedTools is switched off even if also allowed.
                allowedTools:       [{ type: String }],
                blockedTools:       [{ type: String }],
                // Tools that need a person to approve them before they run,
                // whatever ai.mcpConfirm is set to. The block list is for tools
                // nobody may call; this is for the ones that are fine with a
                // moderator watching and not otherwise.
                confirmTools:       [{ type: String }],
                // Tools a scheduled task may run with nobody there to approve
                // them. A scheduled run has no channel to post buttons in, so a
                // tool that needs approval is otherwise refused there — which
                // is right by default and wrong for "every morning, add my
                // classes to the calendar". Only read by scheduled runs; a
                // conversation still asks.
                unattendedTools:    [{ type: String }],
                // Whether this server's resources (resources/list, then
                // resources/read) are searched for context when somebody talks
                // to the AI, the way the knowledge base is. Off by default and
                // per connection: a tool runs when the model asks for it, but a
                // resource is read before the model has said anything and lands
                // in the system prompt of every message.
                resources:          { type: Boolean, default: false },
                // Offered only to members with Manage Server: for anyone else
                // the AI does not see this connection at all (see forMember in
                // src/config/mcpServers.js). For a token that is somebody's
                // own account. An OAuth connection is managers-only whatever
                // this says.
                managersOnly:       { type: Boolean, default: false },
                // An OAuth grant, for the servers that accept nothing else
                // (#796). Present instead of `authorizationToken`, not
                // alongside it: a connection authorizes one way or the other,
                // and the client prefers this when it is here.
                //
                // The two tokens and the client secret are encrypted at rest
                // through src/config/secretBox.js, the same as the provider API
                // keys — a refresh token is a long-lived credential for
                // somebody's mailbox or issue tracker, which is a good deal
                // more than the static tokens this field sits next to. None of
                // the three is ever rendered back to the dashboard.
                oauth: {
                    type: new Schema({
                        // The guild this grant belongs to, stored on the grant
                        // rather than threaded through six layers of provider
                        // config. It is what lets the MCP client ask the token
                        // store for a fresh access token without anything in
                        // between having to know guilds exist.
                        guildId:               { type: String, required: true },
                        issuer:                { type: String, required: true },
                        authorizationEndpoint: { type: String, required: true },
                        tokenEndpoint:         { type: String, required: true },
                        // RFC 8707's canonical resource identifier, echoed on
                        // every token request so the grant stays bound to this
                        // server rather than being usable against another.
                        resource:              { type: String, default: null },
                        clientId:              { type: String, required: true },
                        // The same `set: encryptSecret` the provider keys above
                        // use. `sealGrant` in src/services/ai/mcp/oauthStore.js
                        // already encrypts on the store's own path, and this is
                        // deliberately belt and braces: `encryptSecret` returns
                        // an already-sealed value untouched, so the two compose,
                        // and any future write that reaches the schema directly
                        // rather than through the store is covered by default
                        // rather than by somebody remembering.
                        clientSecret:          { type: String, default: null, set: encryptSecret },
                        accessToken:           { type: String, default: null, set: encryptSecret },
                        refreshToken:          { type: String, default: null, set: encryptSecret },
                        // Null when the server issued a token with no
                        // `expires_in`, which means "until it stops working" —
                        // the 401 retry is what covers that case.
                        expiresAt:             { type: Date, default: null },
                        scope:                 { type: String, default: null },
                        connectedBy:           { type: String, default: null },
                        connectedAt:           { type: Date, default: null }
                    }, { _id: false }),
                    default: null
                },
                addedBy:            { type: String, default: null },
                createdAt:          { type: Date, default: Date.now }
            }],
            validate: {
                validator: distinctMcpServerNames,
                message: 'mcpServers contains duplicate name values.'
            }
        },
        // Which MCP tool calls wait for a person to click Approve in the
        // channel. 'destructive' and 'writes' both read the tool annotations
        // the server publishes, and differ over a tool that publishes none:
        // 'destructive' believes it, 'writes' asks anyway. See
        // CONFIRM_MODES in src/config/mcpServers.js.
        mcpConfirm: {
            type: String,
            enum: ['off', 'destructive', 'writes', 'always'],
            default: 'off'
        },
        // How a guild on Claude reaches its MCP servers: Anthropic's connector
        // opens the connections on their side and the bot never sees the calls,
        // so approvals, the tool line in the reply and the activity ledger do
        // not apply on that route. 'auto' takes the connector unless the guild
        // has asked for something only the client route can do. See MCP_ROUTES
        // in src/config/mcpServers.js. Ignored by every other provider, which
        // has only ever had the one route.
        mcpRoute: {
            type: String,
            enum: ['auto', 'connector', 'client'],
            default: 'auto'
        },
        // Who may click "Run it" on a tool call waiting for approval (#1143):
        // the member who asked (or a moderator), or moderators only — the
        // default since the AI-layer audit. See MCP_APPROVERS in
        // src/config/mcpServers.js.
        mcpApprover: {
            type: String,
            enum: ['requester', 'managers'],
            default: 'managers'
        },
        // Allow the AI to execute in-channel actions (polls, reminders, mod suggestions)
        actionsEnabled: { type: Boolean, default: false },
        // Whether `/ai task` is available on this server (#835). Off by default
        // and per guild, because a task turn is a much larger unit of spend than
        // a chat message — three times the tool rounds and five times the wall
        // clock — and it runs detached, so the bot keeps working after the
        // person who asked has walked away. Guarded further by an allowance of
        // its own in services/ai/rateLimit.js.
        taskModeEnabled: { type: Boolean, default: false },
        // Long-term memory about each member (#833), and how freely the model
        // may write to it. `autoSave` off is the original posture: save_memory
        // posts approval buttons and saves nothing until somebody clicks. On,
        // the model saves and forgets on its own — which suits a server run by
        // one person for themselves, and nobody else. `cap` is per member; every
        // memory rides in the prompt of every reply, so it is a token budget as
        // much as a storage one. See utils/memoryLimits.js.
        memory: {
            autoSave: { type: Boolean, default: false },
            cap: { type: Number, default: 10, min: 1, max: 50 }
        },
        // Whether the model may write what it worked out to the knowledge base
        // as a how-to note, so a later conversation retrieves it (the `learn`
        // tool in services/ai/agentTools.js). Off by default: a note is
        // guild-wide and read back into everybody's prompts, so it is offered
        // only to members with Manage Server.
        learningEnabled: { type: Boolean, default: false },
        // A web_search tool over the operator's SearXNG instance (SEARXNG_URL).
        // Per guild as well as per operator, because each search is another
        // tool round on this guild's budget.
        webSearchEnabled: { type: Boolean, default: false },
        // Keep a searchable log of every AI turn (models/ConversationLog.js)
        // and give the model a search_conversations tool over the asker's own
        // turns. Off by default: it is a year of members' conversations stored,
        // which a community server should decide on rather than inherit.
        conversationSearch: { type: Boolean, default: false },
        // Transcribe voice messages so the model can answer them
        // (services/ai/transcription.js), with the guild's OpenAI or Gemini key.
        // Off by default: each clip is a second paid call, to a service the
        // guild may not otherwise use.
        voiceTranscription: { type: Boolean, default: false },
        // Read the reply aloud as well (services/ai/speech.js; modes in
        // config/aiVoice.js). The audio is in addition to the text, never
        // instead of it. Off by default: each spoken reply is another paid call.
        voiceReplies: { type: String, enum: VOICE_REPLY_MODES, default: 'off' },
        // A generate_image tool (services/ai/images.js), with the guild's
        // OpenAI or Gemini key. Off by default: one image costs about what a
        // few dozen chat replies do.
        imageGeneration: { type: Boolean, default: false },
        // Which service draws first and with which model (config/aiImages.js).
        // Set on the dashboard; an empty model is the operator's default for
        // that service.
        imageService: { type: String, enum: IMAGE_SERVICES, default: 'auto' },
        imageModels: {
            openai: { type: String, default: null, maxlength: 100 },
            gemini: { type: String, default: null, maxlength: 100 },
            openrouter: { type: String, default: null, maxlength: 100 },
            higgsfield: { type: String, default: null, maxlength: 100 }
        },
        // Providers to answer with when the primary cannot (services/ai/index.js):
        // down, overloaded, rate-limited, or refusing the key. Tried in order,
        // each with this guild's own key for it; a null model is that
        // provider's default. At most two.
        fallbacks: {
            type: [{
                _id: false,
                provider: { type: String, enum: ['openai', 'gemini', 'anthropic', 'ollama', 'openrouter'], required: true },
                model: { type: String, default: null }
            }],
            default: [],
            validate: { validator: list => list.length <= 2, message: 'At most two backup providers.' }
        },
        dailyDigest: {
            enabled:          { type: Boolean, default: false },
            channelId:        { type: String, default: null },
            sourceChannelIds: [{ type: String }],
            hour:             { type: Number, default: 9, min: 0, max: 23 },
            minute:           { type: Number, default: 0, min: 0, max: 59 },
            timezone:         { type: String, default: 'UTC' },
            lastRun:          { type: Date, default: null }
        }
    },

    autoRoles: [{
        roleId: { type: String, required: true }
    }],

    reactionRoles: [{
        messageId: { type: String, required: true },
        channelId: { type: String, required: true },
        emoji: { type: String, required: true },
        roleId: { type: String, required: true }
    }],

    levelRoles: [{
        level: { type: Number, required: true },
        roleId: { type: String, required: true }
    }],

    shop: [{
        name: { type: String, required: true },
        itemId: { type: String, default: null },
        description: { type: String, default: '' },
        price: { type: Number, required: true },
        roleId: { type: String, default: null },
        stock:     { type: Number, default: -1 },
        // The item's artwork is NOT here (#888). It used to be: `imageData` was
        // a Buffer of up to 512 KB on this subdocument, in an array with no
        // bound, inside the document every cached settings read pulls. That put
        // a guild's illustrated shop on a path to the 16 MB BSON ceiling, made
        // the upload route rewrite the whole document, and left every reader
        // owing a projection it could forget. Images live in the `ItemImage`
        // collection now, keyed `{ guildId, 'shop:<itemId>' }` beside the
        // activity images — see models/itemImageKeys.js and migration 022.
        createdAt: { type: Date, default: null },
        // ── Dynamic pricing (issue #354) ──
        // basePrice is the canonical anchor; currentPrice is what buyers actually pay.
        // demandScore drifts up on buys and down on idle ticks / market listings.
        basePrice:     { type: Number, default: null },
        currentPrice:  { type: Number, default: null },
        demandScore:   { type: Number, default: 0 },
        priceHistory:  [{
            at:    { type: Date,   required: true },
            price: { type: Number, required: true },
            demandScore: { type: Number, default: 0 }
        }]
    }],

    shopDefaultsSeeded: { type: Boolean, default: false },

    // Dynamic pricing config for shop items
    dynamicPricing: {
        enabled:         { type: Boolean, default: false },
        volatility:      { type: String, enum: ['low', 'medium', 'high'], default: 'medium' },
        // ±band as a fraction of basePrice; capped here at recalc time
        priceBand:       { type: Number, default: 0.5, min: 0.05, max: 0.9 },
        // How often the scheduled job recalculates prices (minutes)
        recalcMinutes:   { type: Number, default: 60, min: 15, max: 1440 },
        lastRecalcAt:    { type: Date, default: null }
    },

    // Ranked duel ladder (issue #339)
    rankedDuels: {
        enabled:           { type: Boolean, default: true },
        minBet:            { type: Number, default: 100, min: 1 },
        kFactor:           { type: Number, default: 32, min: 8, max: 64 },
        seasonDurationDays:{ type: Number, default: 60, min: 7, max: 365 },
        currentSeasonId:   { type: String, default: null },
        seasonStartedAt:   { type: Date,   default: null },
        seasonEndsAt:      { type: Date,   default: null },
        seasonNumber:      { type: Number, default: 1, min: 1 },
        // Top-3 reward at season end
        topReward:         { type: Number, default: 50_000, min: 0 },
        announceChannelId: { type: String, default: null }
    },

    // Account prestige settings (issue #342)
    accountPrestige: {
        enabled:              { type: Boolean, default: true },
        minLevelToPrestige:   { type: Number, default: 50, min: 5 },
        softPrestigeAt:       { type: Number, default: 25, min: 5 },  // optional soft prestige threshold
        announceChannelId:    { type: String, default: null },
        // Server role granted to high-prestige users (optional)
        eliteRoleId:          { type: String, default: null },
        eliteRoleMinRank:     { type: Number, default: 5, min: 1 }
    },

    // Server investment districts — cooperative money sink
    districts: {
        type: [{
            districtId:    { type: String, required: true },
            pool:          { type: Number, default: 0 },
            goal:          { type: Number, default: 1_000_000 },
            activeUntil:   { type: Date,   default: null },
            topContributors: [{
                userId:   { type: String, required: true },
                username: { type: String, default: '' },
                amount:   { type: Number, default: 0 },
            }],
        }],
        default: () => [
            { districtId: 'marketplace', pool: 0, goal: 1_000_000, activeUntil: null, topContributors: [] },
            { districtId: 'bank',        pool: 0, goal: 1_000_000, activeUntil: null, topContributors: [] },
            { districtId: 'underground', pool: 0, goal: 1_000_000, activeUntil: null, topContributors: [] },
            { districtId: 'wilderness',  pool: 0, goal: 1_000_000, activeUntil: null, topContributors: [] },
            { districtId: 'arena',       pool: 0, goal: 1_000_000, activeUntil: null, topContributors: [] },
        ],
    },
    districtAnnounceChannelId: { type: String, default: null },

    jobTiers: [{
        tier:      { type: Number, required: true, min: 1, max: 4 },
        name:      { type: String, required: true },
        minShifts: { type: Number, default: 0, min: 0 }
    }],

    jobs: [{
        name:   { type: String, required: true },
        emoji:  { type: String, default: '' },
        tier:   { type: Number, default: 1, min: 1, max: 4 },
        minPay: { type: Number, default: 50, min: 0 },
        maxPay: { type: Number, default: 150, min: 0 }
    }],

    raidDetection: {
        enabled: { type: Boolean, default: false },
        threshold: { type: Number, default: 10, min: 1 },
        windowSeconds: { type: Number, default: 60, min: 1 },
        minAccountAgeDays: { type: Number, default: 7, min: 0 },
        action: {
            type: String,
            enum: ['alert', 'quarantine', 'kick'],
            default: 'alert'
        },
        quarantineRoleId: { type: String, default: null },
        alertChannelId: { type: String, default: null },
        caseIdCounter: { type: Number, default: 0, min: 0 },
        autoDisable: { type: Boolean, default: true },
        calmWindowSeconds: { type: Number, default: 300, min: 30 },
        requireManualDisable: { type: Boolean, default: false },
        raidModeActive: { type: Boolean, default: false },
        raidModeActivatedBy: { type: String, enum: ['auto', 'manual', null], default: null },
        raidModeActivatedAt: { type: Date, default: null }
    },

    antiNuke: {
        enabled: { type: Boolean, default: false },
        alertChannelId: { type: String, default: null },
        whitelistUserIds: [{ type: String }],
        whitelistRoleIds: [{ type: String }],
        // Per-action thresholds: how many of an action a single user can take
        // within `windowSeconds` before they trip the punishment.
        windowSeconds: { type: Number, default: 30, min: 5 },
        thresholds: {
            channelDelete: { type: Number, default: 3, min: 1 },
            channelCreate: { type: Number, default: 5, min: 1 },
            roleDelete:    { type: Number, default: 3, min: 1 },
            roleCreate:    { type: Number, default: 5, min: 1 },
            ban:           { type: Number, default: 3, min: 1 },
            kick:          { type: Number, default: 5, min: 1 },
            webhookCreate: { type: Number, default: 2, min: 1 }
        },
        // What to do to the offending user (the one whose action burst tripped).
        punishment: {
            type: String,
            enum: ['alert', 'strip-roles', 'kick', 'ban'],
            default: 'strip-roles'
        },
        // If true, the bot will lock all text channels (deny SendMessages for @everyone)
        // when a nuke event fires, until /lockdown end is run.
        autoLockdown: { type: Boolean, default: false },
        // Active lockdown bookkeeping (so we can restore permissions on /lockdown end).
        lockdown: {
            active: { type: Boolean, default: false },
            startedAt: { type: Date, default: null },
            startedBy: { type: String, default: null },
            reason: { type: String, default: null },
            // Channels that had their @everyone SendMessages overwrite changed by the
            // lockdown so we can revert. Only stores channels the bot touched.
            affectedChannels: [{
                channelId: { type: String, required: true },
                hadOverwrite: { type: Boolean, default: false },
                previousAllow: { type: String, default: null },
                previousDeny:  { type: String, default: null }
            }]
        },
        // Optional join gate: refuse joins from accounts younger than N days.
        joinGate: {
            enabled: { type: Boolean, default: false },
            minAccountAgeDays: { type: Number, default: 3, min: 0 },
            action: {
                type: String,
                enum: ['kick', 'ban'],
                default: 'kick'
            }
        }
    },

    caseSettings: {
        slaHours: { type: Number, default: 48, min: 1 },
        slaChannelId: { type: String, default: null },
        nextCaseId: { type: Number, default: 1, min: 1 }
    },

    quests: {
        enabled: { type: Boolean, default: false },
        notificationChannelId: { type: String, default: null },
        questsPerDay: { type: Number, default: 3, min: 1, max: 6 },
        questsPerWeek: { type: Number, default: 2, min: 1, max: 4 },
        dailyXpReward: { type: Number, default: 50 },
        dailyCoinReward: { type: Number, default: 25 },
        weeklyXpReward: { type: Number, default: 300 },
        weeklyCoinReward: { type: Number, default: 150 }
    },

    activeEvent: {
        type:           { type: String, enum: ['winter_wonderland', 'spooky_season', 'summer_festival', 'valentines_day', 'winter_hunt', 'custom', null], default: null },
        name:           { type: String, default: null },
        emoji:          { type: String, default: null },
        color:          { type: String, default: null },
        startedAt:      { type: Date, default: null },
        endsAt:         { type: Date, default: null },
        coinMultiplier: { type: Number, default: 1.0, min: 1.0, max: 5.0 },
        xpMultiplier:   { type: Number, default: 1.0, min: 1.0, max: 5.0 },
        startedBy:      { type: String, default: null },
        announcementChannelId: { type: String, default: null },
        eventShop: [{
            itemId:      { type: String, required: true },
            name:        { type: String, required: true },
            description: { type: String, default: '' },
            emoji:       { type: String, default: '' },
            cost:        { type: Number, required: true, min: 0 },
            // 'event' charges the event currency; 'coins' charges the wallet.
            currency:    { type: String, enum: ['event', 'coins'], default: 'event' },
            stock:       { type: Number, default: -1 }
        }]
    },

    // Set by `/event end` when it ends the seasonal event the calendar is
    // running, so the hourly sweep does not start that event again before its
    // window closes (#873, pass 23). Outside `activeEvent` because every start
    // and end replaces that sub-document whole.
    eventAutoStartSkip: {
        eventId: { type: String, default: null },
        until:   { type: Date, default: null }
    },

    season: {
        enabled: { type: Boolean, default: false },
        seasonId: { type: String, default: null },
        name: { type: String, default: 'Season 1' },
        startDate: { type: Date, default: null },
        endDate: { type: Date, default: null },
        xpPerTier: { type: Number, default: 100 },
        maxTiers: { type: Number, default: 50 },
        // Premium track unlock price (coin sink) and weekly season-XP cap (pacing)
        premiumCost: { type: Number, default: 100000, min: 0 },
        weeklyXpCap: { type: Number, default: 1500, min: 0 },
        tierRewards: [{
            tier: { type: Number, required: true },
            coins: { type: Number, default: 0 },
            roleId: { type: String, default: null },
            label: { type: String, default: '' }
        }]
    },

    progressionTracks: {
        enabled: { type: Boolean, default: false },
        helperChannels: [{ type: String }],
        creatorBonus: { type: Number, default: 20 },
        helperBonus: { type: Number, default: 20 },
        raiderBonus: { type: Number, default: 20 }
    },

    starboard: {
        enabled: { type: Boolean, default: false },
        channelId: { type: String, default: null },
        emoji: { type: String, default: '⭐' },
        threshold: { type: Number, default: 3 },
        starredMessages: [{ type: String }]
    },

    giveaways: [{
        messageId: { type: String, required: true },
        channelId: { type: String, required: true },
        prize: { type: String, required: true },
        winners: { type: Number, default: 1 },
        endsAt: { type: Date, required: true },
        hostId: { type: String, required: true },
        ended: { type: Boolean, default: false },
        winnerIds: [{ type: String }],
        // Entrant user IDs. Persisted rather than kept on the in-memory Message
        // object so a restart (or a Discord.js message-cache eviction) between
        // the giveaway opening and closing does not silently empty the pool.
        entrantIds: [{ type: String }]
    }],

    tempVoice: {
        enabled: { type: Boolean, default: false },
        lobbyChannelId: { type: String, default: null },
        categoryId: { type: String, default: null },
        activeChannels: [{ type: String }],
        channelName: { type: String, default: "{username}'s VC" },
        userLimit: { type: Number, default: 0 },
        bitrate: { type: Number, default: 64 }
    },

    eventLog: {
        enabled: { type: Boolean, default: false },
        channelId: { type: String, default: null },
        logMessageEdit: { type: Boolean, default: true },
        logMessageDelete: { type: Boolean, default: true },
        logMemberJoin: { type: Boolean, default: true },
        logMemberLeave: { type: Boolean, default: true },
        logRoleChanges: { type: Boolean, default: true },
        logChannelChanges: { type: Boolean, default: true }
    },

    suggestions: {
        enabled: { type: Boolean, default: false },
        channelId: { type: String, default: null },
        upvoteEmoji: { type: String, default: '👍' },
        downvoteEmoji: { type: String, default: '👎' }
    },

    // Private-thread tickets / modmail (#1012). A member opens a private thread
    // in `channelId`; the opener and the members of `supportRoleIds` are added,
    // the bot posts the opening embed with Claim/Close/Transcript buttons. Close
    // archives the thread, files a `ticket` Case (so it shows in the dashboard
    // next to warns and appeals) and posts a transcript to `logChannelId` (or the
    // moderation log when that is blank). `open` is the live set of tickets and
    // `nextTicketId` the per-guild counter, both owned by ticketService.
    tickets: {
        enabled: { type: Boolean, default: false },
        channelId: { type: String, default: null },
        supportRoleIds: [{ type: String }],
        openingMessage: {
            type: String,
            default: 'Thanks for reaching out — a member of the team will be with you shortly.'
        },
        logChannelId: { type: String, default: null },
        // Idle auto-close, in hours; 0 disables it. Swept by ticketService.
        autoCloseHours: { type: Number, default: 0, min: 0, max: 8760 },
        // How many tickets one member may have open at once, and how long they
        // must wait between opening them — this is a spam surface.
        perUserCap: { type: Number, default: 1, min: 1, max: 25 },
        cooldownSeconds: { type: Number, default: 60, min: 0, max: 86400 },
        nextTicketId: { type: Number, default: 1, min: 1 },
        open: [{
            ticketId: { type: Number, required: true },
            threadId: { type: String, required: true },
            channelId: { type: String, required: true },
            openerId: { type: String, required: true },
            subject: { type: String, default: '' },
            claimedBy: { type: String, default: null },
            openedAt: { type: Date, default: Date.now }
        }]
    },

    commandPolicies: {
        enabled: { type: Boolean, default: false },
        exceptions: {
            userIds: [{ type: String }],
            roleIds: [{ type: String }]
        },
        rules: [{
            command: { type: String, required: true },
            effect: { type: String, enum: ['allow', 'deny'], default: 'allow' },
            roleIds: [{ type: String }],
            channelIds: [{ type: String }],
            daysOfWeek: [{ type: Number, min: 0, max: 6 }],
            startHourUtc: { type: Number, min: 0, max: 23, default: null },
            endHourUtc: { type: Number, min: 0, max: 23, default: null }
        }],
        cooldownOverrides: [{
            command: { type: String, required: true },
            roleId: { type: String, required: true },
            cooldownSeconds: { type: Number, min: 0, default: 3 }
        }]
    },

    bibleVerse: {
        enabled: { type: Boolean, default: false },
        channelId: { type: String, default: null },
        time: { type: String, default: '08:00' },
        timezone: { type: String, default: 'UTC' },
        translation: {
            type: String,
            default: 'kjv',
            enum: {
                values: ['kjv', 'niv', 'asv', 'web', 'ylt', 'darby', 'bbe', 'webbe'],
                message: 'bibleVerse.translation must be one of: kjv, niv, asv, web, ylt, darby, bbe, webbe'
            }
        },
        autoRespond: { type: Boolean, default: true }
    },

    achievements: {
        enabled: { type: Boolean, default: false },
        // Per-user reveal: every unlock, mystery beat then the card.
        announcementChannelId: { type: String, default: null },
        // Server-wide broadcast of notable unlocks, in its own channel (e.g. a
        // general chat) so a rare one is seen beyond the reveal channel. Unset
        // means no broadcast; the same channel as the reveal is skipped too, so
        // nothing posts twice.
        broadcastChannelId: { type: String, default: null },
        // Minimum tier to broadcast: 'rare' (rare, legendary and secret),
        // 'legendary' (legendary and secret) or 'secret' (secret only).
        // Secret unlocks always broadcast, redacted.
        achievementAnnounceThreshold: { type: String, enum: ['rare', 'secret', 'legendary'], default: 'rare' },
        disabledAchievements: [{ type: String }],
        customAchievements: [{
            id:          { type: String, required: true },
            name:        { type: String, required: true },
            description: { type: String, default: '' },
            emoji:       { type: String, default: '🏆' },
            category:    { type: String, default: 'custom' },
            xpReward:    { type: Number, default: 0, min: 0 },
            coinReward:  { type: Number, default: 0, min: 0 }
        }]
    },

    // Recorded telemetry (memberEvents, commandUsage) lives in its own
    // GuildAnalytics collection — see models/GuildAnalytics.js and
    // migrations/013_split_guild_analytics.js.

    // Server vs server war
    activeWar: {
        opponentGuildId:   { type: String, default: null },
        opponentGuildName: { type: String, default: null },
        initiatorGuildId:  { type: String, default: null },
        status:            { type: String, enum: ['pending', 'active', 'ended', null], default: null },
        myScore:           { type: Number, default: 0 },
        opponentScore:     { type: Number, default: 0 },
        startedAt:         { type: Date, default: null },
        endsAt:            { type: Date, default: null },
        announcementChannelId: { type: String, default: null },
        inviteCode:        { type: String, default: null }
    },

    // 90-day economy season (separate from battle pass season)
    currentSeason: {
        id:        { type: String, default: null },
        name:      { type: String, default: null },
        startedAt: { type: Date, default: null },
        endsAt:    { type: Date, default: null }
    },

    // Server Newspaper (issue #356)
    newspaper: {
        enabled:          { type: Boolean, default: false },
        channelId:        { type: String,  default: null },
        deliveryDay:      { type: Number,  default: 1, min: 0, max: 6 }, // 0=Sun … 6=Sat
        deliveryHourUtc:  { type: Number,  default: 9, min: 0, max: 23 },
        sections: {
            topEarners:        { type: Boolean, default: true },
            levelUps:          { type: Boolean, default: true },
            casinoHighlights:  { type: Boolean, default: true },
            moderationDigest:  { type: Boolean, default: true },
            gameStandouts:     { type: Boolean, default: true },
            quoteOfTheWeek:    { type: Boolean, default: true },
            newMembers:        { type: Boolean, default: true },
            // The signals the paper gained when its sections became a registry
            // (#836). Each reports nothing at all on a server that does not use
            // the feature behind it, so they default on with the rest: a guild
            // that never fought a war simply has no war report.
            warReport:         { type: Boolean, default: true },
            legendaryForges:   { type: Boolean, default: true },
            questLog:          { type: Boolean, default: true },
            championBoard:     { type: Boolean, default: true },
            priceMovers:       { type: Boolean, default: true },
        },
        quoteChannelIds: [{ type: String }],
        lastRunAt:        { type: Date, default: null }
    },

    // Crime Syndicate System (issue #341)
    syndicates: {
        enabled:            { type: Boolean, default: false },
        heistCooldownHours: { type: Number,  default: 4, min: 1, max: 48 },
    },

    // Strategic Heist System (issue #358)
    heist: {
        enabled:               { type: Boolean, default: false },
        cooldownHours:         { type: Number,  default: 6,     min: 1, max: 168 },
        minPlayers:            { type: Number,  default: 2,     min: 2, max: 4 },
        lobbyDurationSeconds:  { type: Number,  default: 60,    min: 30, max: 300 },
        jailDurationMinutes:   { type: Number,  default: 30,    min: 5, max: 1440 },
        maxPayout:             { type: Number,  default: 10000, min: 100 },
        announceChannelId:     { type: String,  default: null }
    },

    // World Exploration System
    exploration: {
        enabled:            { type: Boolean, default: true },
        // Scales all expedition coin payouts (0.1×–5×)
        dropRateMultiplier: { type: Number,  default: 1,   min: 0.1, max: 5 },
        // Shifts event-table weight from quiet/trap rolls toward treasure & secrets (0–0.25)
        rareEventBonus:     { type: Number,  default: 0,   min: 0,   max: 0.25 },
        // Region ids switched off by admins (hidden from /explore and the map)
        disabledRegions:    [{ type: String }],
        // Broadcast secret discoveries to the economy announcement channel
        announceSecrets:    { type: Boolean, default: true }
    },

    // Public server page (#1018) — the guild's read-only, opt-in public face at
    // /s/:guildId. Off by default: a guild that never turns this on serves 404
    // for both the server page and every player card under it, so enabling the
    // dashboard does not put anyone's server on the open web without a choice.
    //
    // `slug` is an optional vanity id the page can also be reached by (/s/:slug);
    // null means the guild id is the only address. `leaderboards` is which boards
    // the admin has ticked to show — nothing is shown by default beyond the
    // server header, so an admin turns the page on and then chooses what it says.
    publicPage: {
        enabled: { type: Boolean, default: false },
        // Lowercase letters, digits and hyphens; 3–32 chars. Validated where it
        // is written (dashboard settings route) and unique where it is set — see
        // the sparse index below.
        slug:    { type: String, default: null },
        // Which top-ten leaderboards the public page renders. All off by default:
        // turning the page on shows the server header only until the admin ticks
        // a board, so nothing about members is exposed by the mere act of
        // enabling it.
        leaderboards: {
            level:        { type: Boolean, default: false },
            wealth:       { type: Boolean, default: false },
            streak:       { type: Boolean, default: false },
            achievements: { type: Boolean, default: false },
        },
        // The three server-wide sections, each drawn from data the guild already
        // publishes inside Discord. On by default because none of them names a
        // member who has not opted in: champions shows the weekly race leaders by
        // username, districts is a coin total, the event is server-wide.
        showChampions: { type: Boolean, default: true },
        showEvent:     { type: Boolean, default: true },
        showDistricts: { type: Boolean, default: true },
    },

    // Scheduler claim timestamps — prevent duplicate runs across cron restarts
    potwLastRunAt:          { type: Date, default: null },
    bankInterestLastRunAt:  { type: Date, default: null },
    badgesLastAwardedAt:    { type: Date, default: null },
    badgesAwardLeaseAt:     { type: Date, default: null },

    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now }
});

// ── Indexes ─────────────────────────────────────────────────────────────────
//
// #576. The schema is the home for index definitions — here and in User.js,
// which already declared eleven this way. Index truth used to be split: the
// only thing this model said was `unique` on guildId, while migration 001
// created two more on the guilds collection, so answering "what is indexed"
// meant reading both files and hoping neither had drifted. It had: 001's
// `idx_giveaways_active` was built for a giveaway sweep that has since been
// rewritten, and indexes paths (`giveaways.ended`, `giveaways.endsAt`) that no
// query in the codebase filters on. Migration 015 drops it.
//
// A migration still creates an index when — and only when — the schema cannot
// say the thing: dropping one Mongoose would never drop on its own, or renaming
// one in place. `idx_guilds_rssfeeds` below is declared under the exact name and
// spec 001 built it with, so an existing deployment already has it and
// autoIndex finds nothing to do; a fresh one gets it from here.
//
// Every index below is partial or sparse, which matters more on this collection
// than on most: a guild document carries analytics history and inline shop item
// image Buffers, and each of these queries is a scheduled sweep looking for the
// few guilds that have a feature turned on. A partial index holds only the
// documents matching its filter, so guilds with the feature off cost nothing to
// index and are never read.

// giveawayService.checkGiveaways — every guild holding at least one giveaway.
guildSchema.index({ 'giveaways.0': 1 }, { name: 'idx_guilds_giveaways', sparse: true });

// rssService.checkFeeds — every guild with at least one feed. Declared here
// under the name and spec migration 001 created it with.
guildSchema.index({ 'rssFeeds.0': 1 }, { name: 'idx_guilds_rssfeeds', sparse: true });

// socialService.checkSocialFeeds — every guild with at least one social
// subscription. Same sparse-on-the-first-element shape as the RSS index above;
// migration 025 builds it under this name for existing deployments.
guildSchema.index({ 'socialFeeds.0': 1 }, { name: 'idx_guilds_socialfeeds', sparse: true });

// tempVoiceService.checkTempVoice — guilds with temp voice on and channels open.
guildSchema.index(
    { 'tempVoice.activeChannels.0': 1 },
    { name: 'idx_guilds_tempvoice_active', partialFilterExpression: { 'tempVoice.enabled': true } }
);

// schedulerService.recalcShopPrices — guilds with dynamic pricing on. The key
// is the flag itself because the sweep filters on nothing else; the partial
// filter is what keeps the index to just those guilds.
guildSchema.index(
    { 'dynamicPricing.enabled': 1 },
    { name: 'idx_guilds_dynamic_pricing', partialFilterExpression: { 'dynamicPricing.enabled': true } }
);

// schedulerService bank-district payout — an $elemMatch on districtId and
// activeUntil. Both keys are paths into the same array, so this is one multikey
// index rather than the parallel-array case Mongo refuses.
guildSchema.index(
    { 'districts.districtId': 1, 'districts.activeUntil': 1 },
    { name: 'idx_guilds_district_active' }
);

// The public page's vanity slug lookup — routes/public.js resolves /s/:slug to a
// guild. Partial rather than sparse: only guilds that set a slug are indexed, and
// the unique constraint makes two guilds claiming the same slug a write error the
// dashboard route reports rather than a silent collision that serves the wrong
// server's page. A null slug is not in the index, so any number of guilds may
// leave it unset.
guildSchema.index(
    { 'publicPage.slug': 1 },
    {
        name: 'idx_guilds_public_slug',
        unique: true,
        partialFilterExpression: { 'publicPage.slug': { $type: 'string' } },
    }
);

// Not indexed, deliberately: the hourly and per-minute sweeps in
// schedulerService, birthdayService, newspaperService, dailyBibleService and
// summaryService follow this same "feature enabled, due now" shape and would
// each take a partial index of their own. They are left alone here because #576
// scoped this to the queries it named, and because ten more indexes on the
// collection every settings save writes is a cost worth measuring first rather
// than assuming. The pattern to copy is directly above.

guildSchema.pre('save', function() {
    this.updatedAt = Date.now();
});

// --- Guild settings cache invalidation ---------------------------------------
//
// utils/guildSettingsCache serves guild configuration to the per-message and
// per-command read paths. Invalidating from here rather than from each write
// site means a newly added writer is covered automatically; middleware also has
// to be attached before model() compiles the schema, which is why it lives in
// this file rather than in the cache module.
//
// Required lazily to avoid a circular import at load time; the handlers
// themselves live beside the cache so they can be unit tested without driving
// Mongoose middleware.
function cacheHook(name, arg) {
    try {
        require('../utils/guildSettingsCache')[name](arg);
    } catch (err) {
        console.error(`[GUILD] Settings cache ${name} failed:`, err.message);
    }
}

// Document writes: Model.create() routes through save(), so this covers both.
guildSchema.post('save', function (doc) {
    cacheHook('onGuildDocumentSaved', doc);
});

// Query writes.
guildSchema.post(
    ['findOneAndUpdate', 'updateOne', 'updateMany', 'findOneAndDelete', 'deleteOne', 'deleteMany', 'replaceOne'],
    function () {
        cacheHook('onGuildQueryWrite', this);
    }
);

module.exports = model('Guild', guildSchema);
