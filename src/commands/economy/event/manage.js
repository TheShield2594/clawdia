'use strict';

// The management half of /event: start, end and status. This was
// commands/admin/event.js, a top-level command of its own, until the five
// single-holiday activities were folded in beside it (#875).
//
// `start` and `end` need Manage Server and check for it here rather than
// through setDefaultMemberPermissions, because that gate is per *command* and
// this command is mostly player-facing — hiding /event from everyone without
// Manage Server would hide /event snowball too.

const { EmbedBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const Guild = require('../../../models/Guild');
const { getGuildSettings } = require('../../../utils/guildSettingsCache');
const { SEASONAL_EVENTS } = require('../../../data/seasonalEvents');
const {
    buildClearedEvent, sameEventFilter, autoStartSkipFor, announceEventEnd, eventLabel, EVENT_NAME_MAX,
} = require('../../../services/seasonalEventService');
const COLORS = require('../../../utils/embedColors');

const EVENT_TYPE_CHOICES = [
    { name: '❄️ Winter Wonderland',   value: 'winter_wonderland' },
    { name: '🎃 Spooky Season',       value: 'spooky_season' },
    { name: '☀️ Summer Festival',     value: 'summer_festival' },
    { name: "💝 Valentine's Day",     value: 'valentines_day' },
    { name: '🏔️ The Winter Hunt',    value: 'winter_hunt' },
    { name: '✨ Custom',              value: 'custom' },
];

async function handleStatus(interaction) {
    await interaction.deferReply();

    const guildSettings = await getGuildSettings(interaction.guild.id);
    const ev = guildSettings?.activeEvent;

    if (!ev?.type) {
        return interaction.editReply({ content: 'There is no active event on this server right now.' });
    }

    if (ev.endsAt && new Date(ev.endsAt) <= new Date()) {
        return interaction.editReply({ content: 'The last event has expired. No active event right now.' });
    }

    const def = SEASONAL_EVENTS[ev.type];
    const currencyInfo = def?.currency ? `${def.currency.emoji} **${def.currency.name}**` : null;

    const embed = new EmbedBuilder()
        .setColor(ev.color ?? '#5865F2')
        .setTitle(`${ev.emoji ?? '🎉'} ${eventLabel(ev)}`)
        .addFields(
            { name: 'Started', value: `<t:${Math.floor(new Date(ev.startedAt) / 1000)}:R>`, inline: true },
            { name: 'Ends',    value: ev.endsAt ? `<t:${Math.floor(new Date(ev.endsAt) / 1000)}:R>` : 'Ongoing', inline: true },
            { name: 'Started By', value: ev.startedBy === 'auto' ? '🤖 Auto (seasonal)' : `<@${ev.startedBy}>`, inline: true }
        )
        .setTimestamp();

    if (ev.xpMultiplier > 1)   embed.addFields({ name: '⭐ XP Boost',   value: `${ev.xpMultiplier}x`,   inline: true });
    if (ev.coinMultiplier > 1) embed.addFields({ name: '💰 Coin Boost', value: `${ev.coinMultiplier}x`, inline: true });
    if (currencyInfo) embed.addFields({ name: '🪙 Event Currency', value: currencyInfo, inline: true });

    if (ev.eventShop?.length) {
        const shopLines = ev.eventShop.slice(0, 5)
            .map(s => `${s.emoji || '•'} **${s.name}** — ${s.cost} ${s.currency === 'coins' ? 'coins' : (def?.currency?.emoji ?? '🪙')}`)
            .join('\n');
        embed.addFields({ name: '🛒 Event Shop Preview', value: shopLines + (ev.eventShop.length > 5 ? '\n*…and more*' : '') });
    }

    embed.setFooter({ text: 'Use /eventshop to browse and purchase event items' });
    return interaction.editReply({ embeds: [embed] });
}

async function handleStart(interaction) {
    await interaction.deferReply();

    // Read through the model rather than getGuildSettings: this value decides
    // whether the write below happens, and a cached read would put up to a TTL
    // between the two — long enough for a second /event start to pass the same
    // check. The projection is what made the cached read worth having, so the
    // read stays narrow either way.
    const guildSettings = await Guild.findOne(
        { guildId: interaction.guild.id }, 'activeEvent economy.announcementChannelId'
    ).lean();
    const current = guildSettings?.activeEvent;

    if (current?.type && !(current.endsAt && new Date(current.endsAt) <= new Date())) {
        return interaction.editReply({
            content: `There is already an active event: **${eventLabel(current)}**. Use \`/event end\` first.`
        });
    }

    const type            = interaction.options.getString('type');
    const durationHours   = interaction.options.getInteger('duration_hours') ?? 24;
    const customName      = interaction.options.getString('name');
    const coinMultiplier  = interaction.options.getNumber('coin_multiplier');
    const xpMultiplier    = interaction.options.getNumber('xp_multiplier');
    const announceCh      = interaction.options.getChannel('announcement_channel');

    const def = SEASONAL_EVENTS[type];
    const endsAt = new Date(Date.now() + durationHours * 3_600_000);

    const eventName = customName || def?.name || 'Custom Event';
    const finalCoinMult = coinMultiplier ?? def?.coinMultiplier ?? 2.0;
    const finalXpMult   = xpMultiplier   ?? def?.xpMultiplier   ?? 1.5;

    const shop = def?.shop?.map(s => ({
        itemId:      s.itemId,
        name:        s.name,
        description: s.description ?? '',
        emoji:       s.emoji ?? '',
        cost:        s.cost,
        currency:    s.currency ?? 'event',
        stock:       s.stock ?? -1
    })) ?? [];

    const newEvent = {
        type,
        name:           eventName,
        emoji:          def?.emoji ?? '🎉',
        color:          def?.color ?? '#5865F2',
        startedAt:      new Date(),
        endsAt,
        coinMultiplier: finalCoinMult,
        xpMultiplier:   finalXpMult,
        startedBy:      interaction.user.id,
        announcementChannelId: announceCh?.id ?? guildSettings?.economy?.announcementChannelId ?? null,
        eventShop:      shop
    };

    // The uncached read above is still a read: a second /event start, or the
    // hourly sweep starting the seasonal event, could pass the same check and
    // land first, and an unguarded $set then replaced that event (#873, pass
    // 23). The write is guarded on the event that was read — none, or the
    // expired one — and a miss means something else started in between.
    //
    // A guild with no document yet gets one first, with no event. Upserting the
    // event itself on `{ guildId }` left two first-ever starts both matching
    // that filter once the first had inserted, so the second replaced it. A
    // racing insert answers E11000, which only means the document exists now.
    if (!guildSettings) {
        await Guild.updateOne(
            { guildId: interaction.guild.id },
            { $setOnInsert: { guildId: interaction.guild.id, name: interaction.guild.name } },
            { upsert: true }
        ).catch(err => { if (err?.code !== 11000) throw err; });
    }
    const started = await Guild.findOneAndUpdate(
        { guildId: interaction.guild.id, ...sameEventFilter(current) },
        { $set: { activeEvent: newEvent } },
        { new: true }
    );
    if (!started) {
        return interaction.editReply({
            content: 'Another event was started while this one was being set up. Check `/event status`.'
        });
    }

    const embed = new EmbedBuilder()
        .setColor(newEvent.color)
        .setTitle(`${newEvent.emoji} Event Started: ${eventLabel(newEvent)}`)
        .addFields(
            { name: 'Duration',       value: `${durationHours} hours`, inline: true },
            { name: 'Ends',           value: `<t:${Math.floor(endsAt / 1000)}:R>`, inline: true },
            { name: '💰 Coin Boost',  value: `${finalCoinMult}x`, inline: true },
            { name: '⭐ XP Boost',    value: `${finalXpMult}x`, inline: true }
        )
        .setTimestamp();

    if (def?.currency) {
        embed.addFields({ name: '🪙 Event Currency', value: `${def.currency.emoji} ${def.currency.name}` });
    }

    // Post announcement if channel provided
    if (announceCh?.isTextBased()) {
        const announceEmbed = new EmbedBuilder()
            .setColor(newEvent.color)
            .setTitle(`${newEvent.emoji} ${eventLabel(newEvent)} Has Begun!`)
            .setDescription(buildStartDescription(newEvent, def))
            .setTimestamp();
        announceCh.send({ embeds: [announceEmbed] }).catch(() => {});
    }

    return interaction.editReply({ embeds: [embed] });
}

async function handleEnd(interaction) {
    await interaction.deferReply();

    // Uncached and projected, for the reason handleStart gives.
    const guildSettings = await Guild.findOne(
        { guildId: interaction.guild.id }, 'activeEvent economy.announcementChannelId'
    ).lean();
    const current = guildSettings?.activeEvent;

    if (!current?.type) {
        return interaction.editReply({ content: 'There is no active event to end.' });
    }

    // Ending the seasonal event the calendar is running used to last until the
    // sweep's next hourly tick, which started the same event again and
    // announced it as new (#873, pass 23). The marker holds it off until its
    // window closes; `/event start` can still run it again on purpose.
    const skip = autoStartSkipFor(current);
    const $set = { activeEvent: buildClearedEvent() };
    if (skip) $set.eventAutoStartSkip = skip;

    // Guarded on the event that was read, so an end racing a new start (an
    // admin's, or the sweep's) cannot clear an event nobody asked to end.
    const ended = await Guild.findOneAndUpdate(
        { guildId: interaction.guild.id, ...sameEventFilter(current) },
        { $set }
    );
    if (!ended) {
        return interaction.editReply({
            content: 'The event changed while this was running, so nothing was ended. Check `/event status`.'
        });
    }

    // The sweep announces an event it ends; one ended here was announced
    // starting and would otherwise never be announced over.
    await announceEventEnd(interaction.guild, current, guildSettings);

    return interaction.editReply({
        embeds: [new EmbedBuilder()
            .setColor(COLORS.NEUTRAL)
            .setTitle('Event Ended')
            .setDescription(`**${eventLabel(current)}** has been ended early by ${interaction.user}.`
                + (skip ? '\nIt won\'t start again on its own this season; use `/event start` to run it again.' : ''))
            .setTimestamp()]
    });
}

function buildStartDescription(ev, def) {
    const lines = [];
    if (ev.xpMultiplier > 1)   lines.push(`⭐ **${ev.xpMultiplier}x XP** all event long`);
    if (ev.coinMultiplier > 1) lines.push(`💰 **${ev.coinMultiplier}x Coins** all event long`);
    if (def?.currency)          lines.push(`🪙 Earn **${def.currency.name}** ${def.currency.emoji} to spend in the event shop`);
    lines.push(`⏰ Ends <t:${Math.floor(new Date(ev.endsAt) / 1000)}:R>`);
    lines.push('\nUse `/event status` for info and `/eventshop` to spend event currency!');
    return lines.join('\n');
}

// EVENT_TYPE_CHOICES is the option list for `/event start`; index.js needs it
// to build the command.
module.exports = { EVENT_TYPE_CHOICES, EVENT_NAME_MAX, handleStart, handleEnd, handleStatus, requireManageGuild };

/**
 * The gate on the two subcommands that change what event is running.
 * @returns {Promise<boolean>} false when the reply has already been sent.
 */
async function requireManageGuild(interaction) {
    if (interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) return true;
    await interaction.reply({
        content: 'You need **Manage Server** permission to manage events.',
        flags: MessageFlags.Ephemeral,
    });
    return false;
}
