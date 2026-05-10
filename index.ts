import {
  Client,
  GatewayIntentBits,
  SlashCommandBuilder,
  REST,
  Routes,
  ChannelType,
  PermissionFlagsBits,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  Guild,
  type VoiceState,
  type TextChannel,
  type VoiceChannel,
  type AnyThreadChannel,
  type ButtonInteraction,
  type ModalSubmitInteraction,
} from "discord.js";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = resolve(__dirname, "../data");
const SETTINGS_FILE = resolve(DATA_DIR, "settings.json");
const TICKETS_FILE = resolve(DATA_DIR, "tickets.json");

// ─── Data helpers ────────────────────────────────────────────────────────────

function ensureDataDir() {
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
}

function loadJson<T>(file: string, fallback: T): T {
  try {
    if (existsSync(file)) return JSON.parse(readFileSync(file, "utf-8")) as T;
  } catch { /* ignore */ }
  return fallback;
}

function saveJson(file: string, data: unknown) {
  ensureDataDir();
  writeFileSync(file, JSON.stringify(data, null, 2));
}

// ─── Settings ────────────────────────────────────────────────────────────────

interface GuildSettings {
  // Voice support
  supportChannelId?: string;
  notificationChannelId?: string;
  teamRoleId?: string;
  pingEnabled: boolean;
  // Ticket roles: type -> role IDs
  ticketRoles: Record<string, string[]>;
}

type SettingsMap = Record<string, GuildSettings>;

const settings = loadJson<SettingsMap>(SETTINGS_FILE, {});

function getGuildSettings(guildId: string): GuildSettings {
  if (!settings[guildId]) {
    settings[guildId] = { pingEnabled: true, ticketRoles: {} };
  }
  const gs = settings[guildId]!;
  if (!gs.ticketRoles) gs.ticketRoles = {};
  return gs;
}

function saveSettings() { saveJson(SETTINGS_FILE, settings); }

// ─── Tickets ─────────────────────────────────────────────────────────────────

interface TicketRecord {
  threadId: string;
  guildId: string;
  type: string;
  createdBy: string;
  createdByTag: string;
  openedAt: number;
  claimedBy?: string;
  claimedByTag?: string;
  claimedAt?: number;
  closedBy?: string;
  closedByTag?: string;
  closedAt?: number;
  closeReason?: string;
  closed: boolean;
  claimed: boolean;
  controlMessageId?: string;
}

type TicketsMap = Record<string, TicketRecord>;

const tickets = loadJson<TicketsMap>(TICKETS_FILE, {});

function saveTickets() { saveJson(TICKETS_FILE, tickets); }

// ─── Ticket types ─────────────────────────────────────────────────────────────

const TICKET_TYPES = {
  supporter:  { label: "Supporter",   emoji: "🛡️", category: "application" },
  builder:    { label: "Builder",     emoji: "🔨", category: "application" },
  creator:    { label: "Creator",     emoji: "🎬", category: "application" },
  content:    { label: "Content",     emoji: "📸", category: "application" },
  general:    { label: "General",     emoji: "📋", category: "general" },
  entbannung: { label: "Entbannung",  emoji: "⚖️", category: "general" },
  bug:        { label: "Bug-Report",  emoji: "🐛", category: "general" },
  clanverify: { label: "Clan Verify", emoji: "🏰", category: "general" },
} as const;

type TicketType = keyof typeof TICKET_TYPES;

// ─── Client ───────────────────────────────────────────────────────────────────

const token = process.env["DISCORD_BOT_TOKEN"];
if (!token) { console.error("DISCORD_BOT_TOKEN fehlt!"); process.exit(1); }

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMessages,
  ],
});

// ─── Commands ─────────────────────────────────────────────────────────────────

const commands = [
  // ── Voice support ──
  new SlashCommandBuilder()
    .setName("setsprachsupport")
    .setDescription("Lege den Sprachkanal für den Support fest")
    .addChannelOption(o => o.setName("kanal").setDescription("Support-Sprachkanal").addChannelTypes(ChannelType.GuildVoice).setRequired(true))
    .addChannelOption(o => o.setName("benachrichtigung").setDescription("Benachrichtigungskanal (optional)").addChannelTypes(ChannelType.GuildText).setRequired(false))
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .toJSON(),

  new SlashCommandBuilder()
    .setName("setteamrolle")
    .setDescription("Team-Rolle für Support-Pings festlegen")
    .addRoleOption(o => o.setName("rolle").setDescription("Die Team-Rolle").setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .toJSON(),

  new SlashCommandBuilder()
    .setName("setsupportping")
    .setDescription("Support-Ping aktivieren oder deaktivieren")
    .addStringOption(o => o.setName("status").setDescription("An oder Aus").setRequired(true)
      .addChoices({ name: "An", value: "an" }, { name: "Aus", value: "aus" }))
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .toJSON(),

  // ── Ticket system ──
  new SlashCommandBuilder()
    .setName("setup")
    .setDescription("Richtet das Ticket-System in diesem Kanal ein")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .toJSON(),

  new SlashCommandBuilder()
    .setName("rolle")
    .setDescription("Rollen für Ticket-Kategorien verwalten")
    .addSubcommand(sub => sub
      .setName("set")
      .setDescription("Rolle für eine Ticket-Kategorie hinzufügen oder entfernen")
      .addStringOption(o => o.setName("kategorie").setDescription("Ticket-Typ").setRequired(true)
        .addChoices(
          { name: "Supporter",   value: "supporter" },
          { name: "Builder",     value: "builder" },
          { name: "Creator",     value: "creator" },
          { name: "Content",     value: "content" },
          { name: "General",     value: "general" },
          { name: "Entbannung",  value: "entbannung" },
          { name: "Bug-Report",  value: "bug" },
          { name: "Clan Verify", value: "clanverify" },
        ))
      .addRoleOption(o => o.setName("rolle").setDescription("Die Rolle").setRequired(true))
      .addBooleanOption(o => o.setName("aktiv").setDescription("true = hinzufügen, false = entfernen").setRequired(true))
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .toJSON(),
].map(c => c);

async function registerCommands() {
  const rest = new REST({ version: "10" }).setToken(token!);
  const appId = client.user!.id;
  const guilds = client.guilds.cache;

  if (guilds.size === 0) {
    console.log("Keine Server gefunden – überspringe Command-Registrierung.");
    return;
  }

  try {
    console.log(`Registriere Commands auf ${guilds.size} Server(n)...`);
    await Promise.all(
      guilds.map(g =>
        rest.put(Routes.applicationGuildCommands(appId, g.id), { body: commands })
      )
    );
    console.log("Commands sofort auf allen Servern registriert!");
  } catch (e) { console.error("Fehler beim Registrieren:", e); }
}

// ─── Setup embed ──────────────────────────────────────────────────────────────

function buildSetupMessage() {
  const bewerbungenEmbed = new EmbedBuilder()
    .setTitle("📋 Bewerbungen")
    .setDescription(
      "Bewerbe dich jetzt für eine unserer offenen Positionen!\n\n" +
      "🛡️ **Supporter** — Hilf der Community\n" +
      "🔨 **Builder** — Erstelle beeindruckende Bauwerke\n" +
      "🎬 **Creator** — Produziere kreative Videos\n" +
      "📸 **Content** — Erstelle Content für unsere Kanäle"
    )
    .setColor(0x5865f2);

  const allgemeinEmbed = new EmbedBuilder()
    .setTitle("🎫 Allgemein")
    .setDescription(
      "Erstelle ein Ticket für dein allgemeines Anliegen.\n\n" +
      "📋 **General** — Allgemeines Anliegen\n" +
      "⚖️ **Entbannung** — Entbannungsantrag einreichen\n" +
      "🐛 **Bug-Report** — Einen Bug melden\n" +
      "🏰 **Clan Verify** — Deinen Clan verifizieren"
    )
    .setColor(0x5865f2);

  const rowBewerbungen = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId("ticket_apply_supporter").setLabel("Supporter").setEmoji("🛡️").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId("ticket_apply_builder").setLabel("Builder").setEmoji("🔨").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId("ticket_apply_creator").setLabel("Creator").setEmoji("🎬").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId("ticket_apply_content").setLabel("Content").setEmoji("📸").setStyle(ButtonStyle.Primary),
  );

  const rowAllgemein = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId("ticket_general_general").setLabel("General").setEmoji("📋").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId("ticket_general_entbannung").setLabel("Entbannung").setEmoji("⚖️").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId("ticket_general_bug").setLabel("Bug-Report").setEmoji("🐛").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId("ticket_general_clanverify").setLabel("Clan Verify").setEmoji("🏰").setStyle(ButtonStyle.Primary),
  );

  return {
    bewerbungen: { embeds: [bewerbungenEmbed], components: [rowBewerbungen] },
    allgemein:   { embeds: [allgemeinEmbed],   components: [rowAllgemein] },
  };
}

// ─── Modals ───────────────────────────────────────────────────────────────────

function buildTicketModal(type: TicketType): ModalBuilder {
  const info = TICKET_TYPES[type];
  const modal = new ModalBuilder().setCustomId(`modal_ticket_${type}`).setTitle(
    info.category === "application" ? `Bewerbung: ${info.label}` : `${info.label} Ticket`
  );

  const rows: ActionRowBuilder<TextInputBuilder>[] = [];

  if (info.category === "application") {
    rows.push(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("age").setLabel("Wie alt bist du?").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(10)
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("why").setLabel(`Warum möchtest du ${info.label} werden?`).setStyle(TextInputStyle.Paragraph).setRequired(true)
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("weaknesses").setLabel("Was sind deine Schwächen?").setStyle(TextInputStyle.Paragraph).setRequired(true)
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("strengths").setLabel("Was sind deine Stärken?").setStyle(TextInputStyle.Paragraph).setRequired(true)
      ),
    );
  } else if (type === "general") {
    rows.push(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("request").setLabel("Was ist dein Anliegen?").setStyle(TextInputStyle.Paragraph).setRequired(true)
      ),
    );
  } else if (type === "entbannung") {
    rows.push(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("reason").setLabel("Warum wurdest du gebannt?").setStyle(TextInputStyle.Paragraph).setRequired(true)
      ),
    );
  } else if (type === "bug") {
    rows.push(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("description").setLabel("Was ist der Bug?").setStyle(TextInputStyle.Paragraph).setRequired(true)
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("steps").setLabel("Wie kann man ihn reproduzieren?").setStyle(TextInputStyle.Paragraph).setRequired(false)
      ),
    );
  } else if (type === "clanverify") {
    rows.push(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("clanname").setLabel("Wie heißt dein Clan?").setStyle(TextInputStyle.Short).setRequired(true)
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("since").setLabel("Seit wann gibt es den Clan?").setStyle(TextInputStyle.Short).setRequired(true)
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("members").setLabel("Wie viele Mitglieder hat der Clan?").setStyle(TextInputStyle.Short).setRequired(true)
      ),
    );
  }

  modal.addComponents(...rows);
  return modal;
}

// ─── Control message ──────────────────────────────────────────────────────────

function buildControlRow(ticket: TicketRecord): ActionRowBuilder<ButtonBuilder> {
  const row = new ActionRowBuilder<ButtonBuilder>();
  if (!ticket.closed) {
    row.addComponents(
      new ButtonBuilder().setCustomId(`tc_${ticket.threadId}`).setLabel("Schließen").setEmoji("🔒").setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(`tcr_${ticket.threadId}`).setLabel("Schließen mit Grund").setEmoji("📝").setStyle(ButtonStyle.Danger),
    );
  }
  return row;
}

function buildControlEmbed(ticket: TicketRecord): EmbedBuilder {
  const embed = new EmbedBuilder().setColor(ticket.closed ? 0xed4245 : ticket.claimed ? 0xfee75c : 0x5865f2);
  if (ticket.closed) {
    embed.setTitle("🔒 Ticket geschlossen").setDescription("Dieses Ticket wurde geschlossen. Sieh das Protokoll unten.");
  } else if (ticket.claimed) {
    embed.setTitle("🟡 In Bearbeitung").setDescription(`✅ Wird bearbeitet von <@${ticket.claimedBy}>`);
  } else {
    embed.setTitle("🎫 Ticket Verwaltung").setDescription("Nutze die Buttons unten um das Ticket zu verwalten.");
  }
  return embed;
}

function buildControlMessage(ticket: TicketRecord) {
  const row = buildControlRow(ticket);
  const embed = buildControlEmbed(ticket);
  return ticket.closed
    ? { embeds: [embed], components: [] }
    : { embeds: [embed], components: [row] };
}

function buildProtocolEmbed(ticket: TicketRecord): EmbedBuilder {
  const info = TICKET_TYPES[ticket.type as TicketType];
  const now = ticket.closedAt ?? Date.now();
  const openedAt = ticket.openedAt ?? now;
  const durationMs = now - openedAt;
  const durationMin = Math.floor(durationMs / 60000);
  const durationHours = Math.floor(durationMin / 60);
  const durationStr = durationHours > 0
    ? `${durationHours}h ${durationMin % 60}min`
    : `${durationMin}min`;

  const embed = new EmbedBuilder()
    .setTitle("📋 Ticket Protokoll")
    .setColor(0x2b2d31)
    .setTimestamp(now)
    .addFields(
      { name: "🎫 Typ",          value: info ? `${info.emoji} ${info.label}` : ticket.type,  inline: true },
      { name: "⏱️ Dauer",        value: durationStr,                                           inline: true },
      { name: "\u200b",          value: "\u200b",                                              inline: true },
      { name: "👤 Eröffnet von", value: `<@${ticket.createdBy}> (${ticket.createdByTag})`,    inline: true },
      { name: "🕐 Eröffnet um",  value: `<t:${Math.floor(openedAt / 1000)}:f>`,               inline: true },
      { name: "\u200b",          value: "\u200b",                                              inline: true },
    );

  if (ticket.claimed && ticket.claimedBy) {
    embed.addFields(
      { name: "✅ Angenommen von", value: `<@${ticket.claimedBy}> (${ticket.claimedByTag ?? ""})`, inline: true },
      { name: "🕐 Angenommen um",  value: ticket.claimedAt ? `<t:${Math.floor(ticket.claimedAt / 1000)}:f>` : "-", inline: true },
      { name: "\u200b",            value: "\u200b", inline: true },
    );
  }

  embed.addFields(
    { name: "🔒 Geschlossen von", value: ticket.closedBy ? `<@${ticket.closedBy}> (${ticket.closedByTag ?? ""})` : "-", inline: true },
    { name: "🕐 Geschlossen um",  value: ticket.closedAt ? `<t:${Math.floor(ticket.closedAt / 1000)}:f>` : "-",         inline: true },
    { name: "\u200b",             value: "\u200b", inline: true },
  );

  if (ticket.closeReason) {
    embed.addFields({ name: "📝 Schließungsgrund", value: ticket.closeReason });
  }

  return embed;
}

// ─── Build form embed ─────────────────────────────────────────────────────────

function buildFormEmbed(type: TicketType, userTag: string, form: Record<string, string>): EmbedBuilder {
  const info = TICKET_TYPES[type];
  const embed = new EmbedBuilder()
    .setTitle(`${info.emoji} ${info.label} Ticket`)
    .setColor(0x5865f2)
    .setFooter({ text: `Ticket von ${userTag}` })
    .setTimestamp();

  if (info.category === "application") {
    embed.addFields(
      { name: "📅 Alter",                 value: form["age"]       ?? "-" },
      { name: `❓ Warum ${info.label}?`,  value: form["why"]       ?? "-" },
      { name: "⬇️ Schwächen",             value: form["weaknesses"] ?? "-" },
      { name: "⬆️ Stärken",              value: form["strengths"] ?? "-" },
    );
  } else if (type === "general") {
    embed.addFields({ name: "💬 Anliegen", value: form["request"] ?? "-" });
  } else if (type === "entbannung") {
    embed.addFields({ name: "❓ Grund des Bans", value: form["reason"] ?? "-" });
  } else if (type === "bug") {
    embed.addFields(
      { name: "🐛 Bug Beschreibung",      value: form["description"] ?? "-" },
      { name: "🔄 Reproduktionsschritte", value: form["steps"] || "Keine Angabe" },
    );
  } else if (type === "clanverify") {
    embed.addFields(
      { name: "🏰 Clan Name",    value: form["clanname"] ?? "-" },
      { name: "📅 Existiert seit", value: form["since"]  ?? "-" },
      { name: "👥 Mitglieder",   value: form["members"]  ?? "-" },
    );
  }

  return embed;
}

// ─── Button handler ───────────────────────────────────────────────────────────

async function handleButton(interaction: ButtonInteraction) {
  const { customId, guild, user } = interaction;

  // Open a ticket — show modal
  if (customId.startsWith("ticket_apply_") || customId.startsWith("ticket_general_")) {
    const type = customId.split("_").at(-1) as TicketType;
    if (!TICKET_TYPES[type]) return;
    await interaction.showModal(buildTicketModal(type));
    return;
  }

  // Close ticket (no reason)
  if (customId.startsWith("tc_") && !customId.startsWith("tcr_") && !customId.startsWith("tclaim_")) {
    const threadId = customId.slice(3);
    const ticket = tickets[threadId];
    if (!ticket || !guild) { await interaction.reply({ content: "Ticket nicht gefunden." }); return; }

    ticket.closed = true;
    ticket.closedBy = user.id;
    ticket.closedByTag = user.tag;
    ticket.closedAt = Date.now();
    saveTickets();

    await updateControlMessage(guild, ticket);
    await sendProtocol(guild, ticket);

    try {
      const thread = await guild.channels.fetch(threadId) as AnyThreadChannel;
      if (thread) await thread.setArchived(true, "Ticket geschlossen");
    } catch { /* ignore */ }

    await interaction.reply({ content: "🔒 Ticket geschlossen." });
    return;
  }

  // Close ticket with reason — show modal
  if (customId.startsWith("tcr_")) {
    const threadId = customId.slice(4);
    const modal = new ModalBuilder()
      .setCustomId(`modal_close_reason_${threadId}`)
      .setTitle("Ticket schließen mit Grund")
      .addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder().setCustomId("reason").setLabel("Grund für das Schließen").setStyle(TextInputStyle.Paragraph).setRequired(true)
        )
      );
    await interaction.showModal(modal);
    return;
  }

  // Claim / Annehmen
  if (customId.startsWith("tclaim_")) {
    const threadId = customId.slice(7);
    const ticket = tickets[threadId];
    if (!ticket || !guild) { await interaction.reply({ content: "Ticket nicht gefunden." }); return; }

    ticket.claimed = true;
    ticket.claimedBy = user.id;
    ticket.claimedByTag = user.tag;
    ticket.claimedAt = Date.now();
    saveTickets();

    await updateControlMessage(guild, ticket);
    await interaction.reply({ content: `✅ Du hast dieses Ticket angenommen.` });
    return;
  }
}

async function updateControlMessage(guild: Guild, ticket: TicketRecord) {
  if (!ticket.controlMessageId) return;
  try {
    const thread = await guild.channels.fetch(ticket.threadId) as AnyThreadChannel | null;
    if (!thread) return;
    const msg = await thread.messages.fetch(ticket.controlMessageId);
    await msg.edit(buildControlMessage(ticket));
  } catch { /* ignore */ }
}

async function sendProtocol(guild: Guild, ticket: TicketRecord) {
  try {
    const thread = await guild.channels.fetch(ticket.threadId) as AnyThreadChannel | null;
    if (!thread) return;
    await thread.send({ embeds: [buildProtocolEmbed(ticket)] });
  } catch { /* ignore */ }
}

// ─── Modal handler ────────────────────────────────────────────────────────────

async function handleModal(interaction: ModalSubmitInteraction) {
  const { customId, guild, user } = interaction;

  // Ticket creation modal
  if (customId.startsWith("modal_ticket_")) {
    const type = customId.slice("modal_ticket_".length) as TicketType;
    if (!TICKET_TYPES[type] || !guild) return;

    await interaction.deferReply({ flags: 64 });

    const channel = interaction.channel;
    if (!channel || channel.type !== ChannelType.GuildText) {
      await interaction.editReply("❌ Dieser Kanal unterstützt keine Threads.");
      return;
    }

    const form: Record<string, string> = {};
    for (const row of interaction.components) {
      for (const comp of row.components) {
        form[comp.customId] = comp.value;
      }
    }

    const info = TICKET_TYPES[type];
    const gs = getGuildSettings(guild.id);
    const threadName = `${info.emoji} ${info.label} | ${user.displayName ?? user.username}`;
    const roleIds = gs.ticketRoles[type] ?? [];
    const roleMentions = roleIds.map(id => `<@&${id}>`).join(" ");

    try {
      const thread = await (channel as TextChannel).threads.create({
        name: threadName,
        type: ChannelType.PrivateThread,
        invitable: false,
        reason: `Ticket von ${user.tag}`,
      });

      // Add ticket creator
      await thread.members.add(user.id);

      const formEmbed = buildFormEmbed(type, user.tag, form);

      // Post form embed with role pings
      await thread.send({ content: roleMentions || undefined, embeds: [formEmbed] });

      // Create ticket record
      const record: TicketRecord = {
        threadId: thread.id,
        guildId: guild.id,
        type,
        createdBy: user.id,
        createdByTag: user.tag,
        openedAt: Date.now(),
        closed: false,
        claimed: false,
      };
      tickets[thread.id] = record;

      // Send control message
      const ctrlMsg = await thread.send(buildControlMessage(record));
      record.controlMessageId = ctrlMsg.id;
      saveTickets();

      await interaction.editReply({ content: `✅ Dein Ticket wurde erstellt: ${thread}` });
    } catch (err) {
      console.error("Fehler beim Erstellen des Thread-Tickets:", err);
      await interaction.editReply("❌ Fehler beim Erstellen. Bitte stelle sicher, dass der Bot die Berechtigung **Private Threads erstellen** hat.");
    }
    return;
  }

  // Close with reason modal
  if (customId.startsWith("modal_close_reason_")) {
    const threadId = customId.slice("modal_close_reason_".length);
    const ticket = tickets[threadId];
    if (!ticket || !guild) { await interaction.reply({ content: "Ticket nicht gefunden." }); return; }

    const reason = interaction.fields.getTextInputValue("reason");

    ticket.closed = true;
    ticket.closedBy = user.id;
    ticket.closedByTag = user.tag;
    ticket.closedAt = Date.now();
    ticket.closeReason = reason;
    saveTickets();

    await updateControlMessage(guild, ticket);
    await sendProtocol(guild, ticket);

    try {
      const thread = await guild.channels.fetch(threadId) as AnyThreadChannel;
      if (thread) await thread.setArchived(true, "Ticket geschlossen mit Grund");
    } catch { /* ignore */ }

    await interaction.reply({ content: "🔒 Ticket geschlossen." });
    return;
  }
}

// ─── Events ───────────────────────────────────────────────────────────────────

client.on("clientReady", async () => {
  console.log(`Bot ist online als ${client.user?.tag}`);
  await registerCommands();
});

client.on("interactionCreate", async (interaction) => {
  try {
    if (interaction.isButton()) {
      await handleButton(interaction);
      return;
    }

    if (interaction.isModalSubmit()) {
      await handleModal(interaction);
      return;
    }

    if (!interaction.isChatInputCommand() || !interaction.guildId) return;

    const guildId = interaction.guildId;
    const gs = getGuildSettings(guildId);

    // ── Voice support commands ──────────────────────────────────────────────
    if (interaction.commandName === "setsprachsupport") {
      const ch = interaction.options.getChannel("kanal");
      const notif = interaction.options.getChannel("benachrichtigung");
      if (!ch) { await interaction.reply({ content: "Kein Kanal ausgewählt." }); return; }
      gs.supportChannelId = ch.id;
      if (notif) gs.notificationChannelId = notif.id;
      saveSettings();
      let txt = `✅ Support-Sprachkanal: **${ch.name}**`;
      if (notif) txt += `\n📢 Benachrichtigungskanal: **${notif.name}**`;
      await interaction.reply({ content: txt });
    }

    else if (interaction.commandName === "setteamrolle") {
      const role = interaction.options.getRole("rolle");
      if (!role) { await interaction.reply({ content: "Keine Rolle." }); return; }
      gs.teamRoleId = role.id;
      saveSettings();
      await interaction.reply({ content: `✅ Team-Rolle: **${role.name}**` });
    }

    else if (interaction.commandName === "setsupportping") {
      const status = interaction.options.getString("status");
      gs.pingEnabled = status === "an";
      saveSettings();
      await interaction.reply({ content: `✅ Ping: **${gs.pingEnabled ? "AN 🔔" : "AUS 🔕"}**` });
    }

    // ── Ticket commands ─────────────────────────────────────────────────────
    else if (interaction.commandName === "setup") {
      const ch = interaction.channel;
      if (!ch) { await interaction.reply({ content: "Fehler: kein Kanal." }); return; }
      const { bewerbungen, allgemein } = buildSetupMessage();
      await ch.send(bewerbungen);
      await ch.send(allgemein);
      await interaction.reply({ content: "✅ Ticket-System wurde eingerichtet!" });
    }

    else if (interaction.commandName === "rolle") {
      if (interaction.options.getSubcommand() === "set") {
        const kategorie = interaction.options.getString("kategorie", true);
        const rolle = interaction.options.getRole("rolle", true);
        const aktiv = interaction.options.getBoolean("aktiv", true);

        if (!gs.ticketRoles[kategorie]) gs.ticketRoles[kategorie] = [];
        const list = gs.ticketRoles[kategorie]!;

        if (aktiv && !list.includes(rolle.id)) {
          list.push(rolle.id);
        } else if (!aktiv) {
          const idx = list.indexOf(rolle.id);
          if (idx !== -1) list.splice(idx, 1);
        }
        saveSettings();

        await interaction.reply({
          content: `✅ Rolle **${rolle.name}** für **${kategorie}** ${aktiv ? "hinzugefügt ✔️" : "entfernt ❌"}.`,
          flags: 64,
        });
      }
    }

  } catch (err) {
    console.error("Interaction error:", err);
  }
});

// ─── Voice support ────────────────────────────────────────────────────────────

const createdVoiceChannels = new Set<string>();

async function sendVoiceNotification(guild: Guild, guildId: string, username: string, channelName: string) {
  const gs = getGuildSettings(guildId);
  if (!gs.pingEnabled) return;

  const pingText = gs.teamRoleId ? `<@&${gs.teamRoleId}>` : undefined;

  let notifCh: TextChannel | undefined;
  if (gs.notificationChannelId) {
    try {
      const c = await guild.channels.fetch(gs.notificationChannelId);
      if (c?.type === ChannelType.GuildText) notifCh = c as TextChannel;
    } catch { /* ignore */ }
  }
  if (!notifCh) {
    const all = await guild.channels.fetch();
    for (const [, c] of all) {
      if (c?.type === ChannelType.GuildText) { notifCh = c as TextChannel; break; }
    }
  }
  if (!notifCh) return;

  const embed = new EmbedBuilder()
    .setTitle("🎧 Neuer Support-Anruf")
    .setDescription(`**${username}** wartet im Sprachsupport!\n\nKanal: **${channelName}**`)
    .setColor(0x5865f2)
    .setTimestamp();

  await notifCh.send({ content: pingText, embeds: [embed] });
}

client.on("voiceStateUpdate", async (oldState: VoiceState, newState: VoiceState) => {
  const guildId = newState.guild.id;
  const gs = getGuildSettings(guildId);
  if (!gs.supportChannelId) return;

  if (newState.channelId === gs.supportChannelId && oldState.channelId !== gs.supportChannelId) {
    const member = newState.member;
    if (!member) return;
    const guild = newState.guild;
    try {
      const supportCh = await guild.channels.fetch(gs.supportChannelId);
      if (!supportCh || supportCh.type !== ChannelType.GuildVoice) return;
      const name = `Support • ${member.displayName}`;
      const newCh = await guild.channels.create({
        name,
        type: ChannelType.GuildVoice,
        parent: (supportCh as VoiceChannel).parentId,
        position: (supportCh as VoiceChannel).position + 1,
      });
      createdVoiceChannels.add(newCh.id);
      await member.voice.setChannel(newCh);
      await sendVoiceNotification(guild, guildId, member.displayName, name);
      console.log(`Voice-Kanal "${name}" erstellt.`);
    } catch (err) {
      console.error("Fehler beim Erstellen des Voice-Kanals:", err);
    }
  }

  if (oldState.channelId && createdVoiceChannels.has(oldState.channelId)) {
    try {
      const ch = await oldState.guild.channels.fetch(oldState.channelId);
      if (ch?.type === ChannelType.GuildVoice && (ch as VoiceChannel).members.size === 0) {
        createdVoiceChannels.delete(oldState.channelId);
        await ch.delete();
        console.log(`Leerer Voice-Kanal "${ch.name}" gelöscht.`);
      }
    } catch {
      createdVoiceChannels.delete(oldState.channelId);
    }
  }
});

client.login(token);
