const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const QRCode = require('qrcode');
const express = require('express');
const axios = require('axios');

// ── Config ────────────────────────────────────────────────────────────────────
const PORT = process.env.BRIDGE_PORT || 3001;
const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';
const MAX_CHATS = parseInt(process.env.MAX_CHATS || '50', 10);
const MAX_MESSAGES = parseInt(process.env.MAX_MESSAGES || '50', 10);

// ── WhatsApp client ───────────────────────────────────────────────────────────
const client = new Client({
  authStrategy: new LocalAuth({ dataPath: '../data/.wwebjs_auth' }),
  puppeteer: {
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-accelerated-2d-canvas',
      '--no-first-run',
      '--no-zygote',
      '--single-process',
      '--disable-gpu',
    ],
  },
});

let clientReady = false;
let qrCodeData = null;

client.on('qr', (qr) => {
  qrCodeData = qr;
  console.log('\n📱 Scan this QR code in WhatsApp > Linked Devices:\n');
  qrcode.generate(qr, { small: true });
  console.log('\nOr open http://localhost:' + PORT + '/qr to scan from browser.\n');
});

client.on('authenticated', () => {
  console.log('✅ WhatsApp authenticated');
  qrCodeData = null;
});

client.on('ready', () => {
  clientReady = true;
  console.log('🟢 WhatsApp client ready');
});

client.on('auth_failure', (msg) => {
  console.error('❌ Auth failure:', msg);
  clientReady = false;
});

client.on('disconnected', (reason) => {
  console.warn('⚠️  WhatsApp disconnected:', reason);
  clientReady = false;
});

// ── Incoming messages → FastAPI webhook ──────────────────────────────────────
client.on('message', async (msg) => {
  // Skip group messages, status updates, and outgoing
  if (msg.isGroupMsg || msg.isStatus || msg.fromMe) return;

  try {
    const contact = await msg.getContact();
    const chat = await msg.getChat();

    const payload = {
      contact_id: msg.from,
      contact_name: contact.pushname || contact.name || msg.from,
      body: msg.body,
      timestamp: new Date(msg.timestamp * 1000).toISOString(),
      direction: 'in',
      chat_name: chat.name,
    };

    await axios.post(`${BACKEND_URL}/webhook`, payload, { timeout: 5000 });
    console.log(`📨 Forwarded message from ${payload.contact_name}`);
  } catch (err) {
    console.error('❌ Failed to forward message to backend:', err.message);
  }
});

// Also handle our own outgoing messages to keep memory up to date
client.on('message_create', async (msg) => {
  if (!msg.fromMe || msg.isGroupMsg) return;

  try {
    const contact = await msg.getContact();
    const payload = {
      contact_id: msg.to,
      contact_name: contact.pushname || contact.name || msg.to,
      body: msg.body,
      timestamp: new Date(msg.timestamp * 1000).toISOString(),
      direction: 'out',
    };

    await axios.post(`${BACKEND_URL}/webhook`, payload, { timeout: 5000 });
  } catch {
    // Best-effort, don't log noise for outgoing
  }
});

// ── Express REST API ──────────────────────────────────────────────────────────
const app = express();
app.use(express.json());

// Health check
app.get('/health', (req, res) => {
  res.json({
    status: clientReady ? 'ready' : 'connecting',
    qr_pending: !!qrCodeData,
  });
});

// QR code as a scannable HTML page
app.get('/qr', async (req, res) => {
  if (clientReady) {
    return res.send(`<!DOCTYPE html><html><body style="font-family:sans-serif;text-align:center;padding:40px">
      <h2 style="color:#25d366">✅ WhatsApp Connected</h2>
      <p>The bridge is authenticated and ready.</p>
    </body></html>`);
  }
  if (!qrCodeData) {
    return res.send(`<!DOCTYPE html><html><head><meta http-equiv="refresh" content="3">
      </head><body style="font-family:sans-serif;text-align:center;padding:40px">
      <h2>⏳ Waiting for QR code…</h2>
      <p>This page will refresh automatically.</p>
    </body></html>`);
  }
  try {
    const dataUrl = await QRCode.toDataURL(qrCodeData, { width: 300, margin: 2 });
    res.send(`<!DOCTYPE html><html><head><meta http-equiv="refresh" content="30">
      <title>Scan QR — Qwen-WA</title></head>
      <body style="font-family:sans-serif;text-align:center;padding:40px;background:#f0f0f0">
        <h2 style="color:#128c7e">📱 Scan with WhatsApp</h2>
        <p style="color:#555">WhatsApp → ⋮ Menu → Linked Devices → Link a Device</p>
        <img src="${dataUrl}" style="border:8px solid white;border-radius:12px;box-shadow:0 4px 20px rgba(0,0,0,0.15)"/>
        <p style="color:#999;font-size:12px;margin-top:16px">QR refreshes every 30s if not scanned</p>
      </body></html>`);
  } catch (err) {
    res.status(500).send('Failed to render QR: ' + err.message);
  }
});

// List last N chats
app.get('/chats', async (req, res) => {
  if (!clientReady) return res.status(503).json({ error: 'Bridge not ready' });

  try {
    const chats = await client.getChats();
    const filtered = chats
      .filter((c) => !c.isGroup)
      .slice(0, MAX_CHATS)
      .map((c) => ({
        id: c.id._serialized,
        name: c.name,
        unread_count: c.unreadCount,
        last_message: c.lastMessage
          ? {
              body: c.lastMessage.body,
              timestamp: new Date(c.lastMessage.timestamp * 1000).toISOString(),
              from_me: c.lastMessage.fromMe,
            }
          : null,
      }));

    res.json(filtered);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Messages for a specific chat
app.get('/messages/:chatId', async (req, res) => {
  if (!clientReady) return res.status(503).json({ error: 'Bridge not ready' });

  try {
    const chatId = decodeURIComponent(req.params.chatId);
    const chat = await client.getChatById(chatId);
    const messages = await chat.fetchMessages({ limit: MAX_MESSAGES });

    const result = messages.map((m) => ({
      id: m.id._serialized,
      body: m.body,
      timestamp: new Date(m.timestamp * 1000).toISOString(),
      direction: m.fromMe ? 'out' : 'in',
      author: m.author || null,
    }));

    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Full message history (all messages)
app.get('/full-messages/:chatId', async (req, res) => {
  if (!clientReady) return res.status(503).json({ error: 'Bridge not ready' });
  try {
    const chatId = decodeURIComponent(req.params.chatId);
    const chat = await client.getChatById(chatId);
    const messages = await chat.fetchMessages({ limit: Infinity });
    const result = messages.map((m) => ({
      id: m.id._serialized,
      body: m.body,
      timestamp: new Date(m.timestamp * 1000).toISOString(),
      direction: m.fromMe ? 'out' : 'in',
    }));
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Send a message (optional — for future use, currently not exposed in UI)
app.post('/send', async (req, res) => {
  if (!clientReady) return res.status(503).json({ error: 'Bridge not ready' });

  const { contact_id, body } = req.body;
  if (!contact_id || !body) return res.status(400).json({ error: 'contact_id and body required' });

  try {
    await client.sendMessage(contact_id, body);
    res.json({ status: 'sent' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`🌉 Bridge REST API listening on http://localhost:${PORT}`);
});

// ── Start ─────────────────────────────────────────────────────────────────────
console.log('🚀 Starting WhatsApp bridge...');
client.initialize().catch((err) => {
  console.error('❌ Failed to initialize WhatsApp client:', err);
  process.exit(1);
});
