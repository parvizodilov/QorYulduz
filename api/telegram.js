module.exports = async function handler(req, res) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const adminId = (process.env.ADMIN_CHAT_ID || '').trim();
  const projectId = 'qoryulduz';
  const baseDocUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/trees`;

  if (!token) {
    return res.status(500).json({ ok: false, error: 'TELEGRAM_BOT_TOKEN topilmadi' });
  }

  // 1. Webhook va bot buyruqlarini sozlash: https://qoryulduz.vercel.app/api/telegram?setup=1
  if (req.method === 'GET' && req.query.setup === '1') {
    const host = req.headers.host;
    const webhookUrl = `https://${host}/api/telegram`;
    const tgRes = await fetch(
      `https://api.telegram.org/bot${token}/setWebhook?url=${encodeURIComponent(webhookUrl)}`
    );
    await fetch(`https://api.telegram.org/bot${token}/setMyCommands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        commands: [
          { command: 'start', description: '🎄 QorYulduz botini ishga tushirish' },
          { command: 'magazin', description: '⭐ QorYulduz Stars & Premium Magazin' },
          { command: 'admin', description: '🛠 Shaxsiy boshqaruv paneli (faqat egasi)' }
        ]
      })
    });
    const data = await tgRes.json();
    return res.status(200).json({ ok: true, webhookUrl, telegram: data });
  }

  if (req.method !== 'POST') {
    return res.status(200).json({ ok: true, status: 'QorYulduz Telegram API ishlamoqda' });
  }

  let body = req.body || {};
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch (e) {
      body = {};
    }
  }

  // 1.5 Faqat asosiy egasining Telegram ID sini tasdiqlash (Boshqaruv paneli uchun)
  if (body.action === 'verify_admin') {
    const userId = String(body.userId || '').trim();
    const isAdmin = Boolean(adminId && userId && userId === adminId);
    return res.status(200).json({ ok: true, isAdmin });
  }

  // 2. @qoryulduz kanaliga obuna bo'lganini haqiqiy tekshirish (getChatMember)
  if (body.action === 'check_sub') {
    const userId = String(body.userId || '').trim();
    const channel = String(body.channel || '@qoryulduz').trim();
    if (!userId) {
      return res.status(400).json({ ok: false, subscribed: false, error: 'userId kerak' });
    }

    try {
      const checkUrl = `https://api.telegram.org/bot${token}/getChatMember?chat_id=${encodeURIComponent(channel)}&user_id=${encodeURIComponent(userId)}`;
      const tgRes = await fetch(checkUrl);
      const tgData = await tgRes.json();

      if (!tgData.ok) {
        const desc = String(tgData.description || '');
        const botNotAdmin = desc.toLowerCase().includes('inaccessible') || desc.toLowerCase().includes('chat not found') || desc.toLowerCase().includes('administrator');
        return res.status(200).json({
          ok: true,
          subscribed: false,
          botNotAdmin,
          error: desc
        });
      }

      const status = tgData.result?.status || 'left';
      const subscribed = ['member', 'administrator', 'creator'].includes(status);
      return res.status(200).json({ ok: true, subscribed, status });
    } catch (e) {
      return res.status(200).json({ ok: false, subscribed: false, error: 'Tarmoq xatoligi' });
    }
  }

  // 3. Do'st testni tugatganda FAQAT savol tuzgan egasining Telegramiga yuborish
  if (body.action === 'notify') {
    const { treeId, friendName, score, total, wish, details } = body;
    if (!treeId) return res.status(400).json({ ok: false, error: 'treeId kerak' });

    const docRes = await fetch(`${baseDocUrl}/${encodeURIComponent(treeId)}`);
    if (!docRes.ok) return res.status(404).json({ ok: false, error: 'Archa topilmadi' });

    const docData = await docRes.json();
    const f = docData.fields || {};
    const targetChatId = f.telegramChatId?.stringValue || f.ownerTgId?.stringValue || '';

    if (!targetChatId) {
      return res.status(200).json({ ok: false, reason: 'Archa egasining Telegram ID si topilmadi' });
    }

    const percent = total > 0 ? Math.round((score / total) * 100) : 0;
    let text = `🎄 <b>Yangi natija keldi!</b>\n\n`;
    text += `👤 <b>Do'stingiz:</b> ${escapeHtml(friendName || "Noma'lum")}\n`;
    text += `🎯 <b>Natija:</b> ${total} tadan ${score} ta to'g'ri (${percent}%)\n`;
    if (wish) {
      text += `💌 <b>Tilagi:</b> <i>"${escapeHtml(wish)}"</i>\n`;
    }
    if (details) {
      text += `\n📋 <b>Javoblar:</b>\n${escapeHtml(details)}`;
    }

    await tgApi(token, 'sendMessage', {
      chat_id: targetChatId,
      text,
      parse_mode: 'HTML'
    });
    return res.status(200).json({ ok: true });
  }

  // 4. Inline tugmalar bosilganda (Faqat ADMIN_CHAT_ID uchun)
  if (body.callback_query) {
    const cb = body.callback_query;
    const chatId = String(cb.message?.chat?.id || '');
    const messageId = cb.message?.message_id;
    const data = cb.data || '';

    if (!adminId || chatId !== adminId) {
      await tgApi(token, 'answerCallbackQuery', {
        callback_query_id: cb.id,
        text: "⛔ Ruxsat yo'q! Bu panel faqat bot egasi uchun.",
        show_alert: true
      });
      return res.status(200).json({ ok: true });
    }

    await tgApi(token, 'answerCallbackQuery', { callback_query_id: cb.id });

    if (data === 'adm:list') {
      const view = await buildTreesListView(baseDocUrl);
      await tgApi(token, 'editMessageText', {
        chat_id: chatId,
        message_id: messageId,
        text: view.text,
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: view.keyboard }
      });
      return res.status(200).json({ ok: true });
    }

    const parts = data.split(':');
    const action = parts[1];
    const treeId = parts[2];

    if (treeId) {
      if (action === 'open' || action === 'lb') {
        const docRes = await fetch(`${baseDocUrl}/${encodeURIComponent(treeId)}`);
        if (docRes.ok) {
          const doc = await docRes.json();
          const f = doc.fields || {};
          if (action === 'open') {
            const nextVal = !(f.isOpen?.booleanValue !== false);
            await patchTreeFields(baseDocUrl, treeId, { isOpen: { booleanValue: nextVal } });
          } else {
            const nextVal = !(f.showLeaderboard?.booleanValue !== false);
            await patchTreeFields(baseDocUrl, treeId, { showLeaderboard: { booleanValue: nextVal } });
          }
        }
      } else if (action === 'tg') {
        await patchTreeFields(baseDocUrl, treeId, {
          telegramChatId: { stringValue: chatId },
          ownerTgId: { stringValue: chatId }
        });
      } else if (action === 'top') {
        const toppers = ['star', 'snow', 'crown', 'crystal'];
        const docRes = await fetch(`${baseDocUrl}/${encodeURIComponent(treeId)}`);
        if (docRes.ok) {
          const doc = await docRes.json();
          const cur = doc.fields?.topper?.stringValue || 'star';
          const next = toppers[(toppers.indexOf(cur) + 1) % toppers.length];
          await patchTreeFields(baseDocUrl, treeId, { topper: { stringValue: next } });
        }
      } else if (action === 'clr1') {
        await tgApi(token, 'editMessageText', {
          chat_id: chatId,
          message_id: messageId,
          text: `⚠️ <b>Tasdiqlang!</b>\n\nUshbu archadagi barcha o'yinchoqlar va do'stlar natijalari o'chiriladi (savollar va silka o'zgarmaydi). Davom etamizmi?`,
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [
              [
                { text: '✅ Ha, tozalash', callback_data: `adm:clr2:${treeId}` },
                { text: '❌ Bekor qilish', callback_data: `adm:t:${treeId}` }
              ]
            ]
          }
        });
        return res.status(200).json({ ok: true });
      } else if (action === 'clr2') {
        await patchTreeFields(baseDocUrl, treeId, { ornaments: { arrayValue: { values: [] } } });
      } else if (action === 'res') {
        const resView = await buildResultsView(baseDocUrl, treeId);
        await tgApi(token, 'editMessageText', {
          chat_id: chatId,
          message_id: messageId,
          text: resView.text,
          parse_mode: 'HTML',
          reply_markup: { inline_keyboard: resView.keyboard }
        });
        return res.status(200).json({ ok: true });
      }

      const detailView = await buildTreeDetailView(baseDocUrl, treeId);
      await tgApi(token, 'editMessageText', {
        chat_id: chatId,
        message_id: messageId,
        text: detailView.text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        reply_markup: { inline_keyboard: detailView.keyboard }
      });
    }

    return res.status(200).json({ ok: true });
  }

  // 5. Oddiy matnli buyruqlar (/start, /magazin, /admin, /id)
  if (body.message && body.message.chat) {
    const chatId = String(body.message.chat.id);
    const text = (body.message.text || '').trim();

    if (text === '/id') {
      await tgApi(token, 'sendMessage', {
        chat_id: chatId,
        text: `🆔 <b>Sizning Telegram ID raqamingiz:</b>\n<code>${chatId}</code>`,
        parse_mode: 'HTML'
      });
      return res.status(200).json({ ok: true });
    }

    if (text.startsWith('/magazin')) {
      await tgApi(token, 'sendMessage', {
        chat_id: chatId,
        text: `🛍️ <b>QorYulduz Online Magazin (@qoryulduz)</b>\n\n⭐ <b>Telegram Stars</b> (50 ⭐ — 10 000 ⭐)\n💎 <b>Telegram Premium</b> (1 / 3 / 6 / 12 oy)\n🎁 <b>Eksklyuziv Sovg'alar</b>\n\nRasmiy kanalimizga o'tib narxlar va aksiyalar bilan tanishing:`,
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: '📢 @qoryulduz Magazin kanaliga kirish', url: 'https://t.me/qoryulduz' }]
          ]
        }
      });
      return res.status(200).json({ ok: true });
    }

    if (text.startsWith('/admin')) {
      if (!adminId || chatId !== adminId) {
        await tgApi(token, 'sendMessage', {
          chat_id: chatId,
          text: `⛔ <b>Ruxsat yo'q!</b>\n\nBoshqaruv paneli faqat bot egasi uchun ochiladi.`,
          parse_mode: 'HTML'
        });
        return res.status(200).json({ ok: true });
      }

      const view = await buildTreesListView(baseDocUrl);
      await tgApi(token, 'sendMessage', {
        chat_id: chatId,
        text: view.text,
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: view.keyboard }
      });
      return res.status(200).json({ ok: true });
    }

    if (text.startsWith('/start t_')) {
      const treeId = text.replace('/start t_', '').trim();
      let ownerName = "Do'stingiz";
      try {
        const docRes = await fetch(`${baseDocUrl}/${encodeURIComponent(treeId)}`);
        if (docRes.ok) {
          const doc = await docRes.json();
          ownerName = doc.fields?.creatorName?.stringValue || ownerName;
        }
      } catch (e) {}

      await tgApi(token, 'sendMessage', {
        chat_id: chatId,
        text: `🎄 <b>${escapeHtml(ownerName)} seni QorYulduz archasiga chaqirdi!</b>\n\nPastdagi tugmani bosib Telegramning o'zida savollarga javob ber va archaga o'z o'yinchog'ingni os ✨`,
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: `🎄 ${ownerName}ning archasini ochish`,
                web_app: { url: `https://qoryulduz.vercel.app/?t=${encodeURIComponent(treeId)}` }
              }
            ]
          ]
        }
      });
      return res.status(200).json({ ok: true });
    }

    if (text.startsWith('/start ref_')) {
      const refUid = text.replace('/start ref_', '').trim();
      await tgApi(token, 'sendMessage', {
        chat_id: chatId,
        text: `🎁 <b>Do'stingiz sizni QorYulduzga taklif qildi!</b>\n\nIlovani oching va <b>+30 ❄️</b> boshlang'ich bonus tangalarni qo'lga kiriting:`,
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: `🎄 Bonusni olish va archa yaratish`,
                web_app: { url: `https://qoryulduz.vercel.app/?ref=${encodeURIComponent(refUid)}` }
              }
            ]
          ]
        }
      });
      return res.status(200).json({ ok: true });
    }

    if (text.startsWith('/start connect_')) {
      const treeId = text.replace('/start connect_', '').trim();
      const ok = await patchTreeFields(baseDocUrl, treeId, {
        telegramChatId: { stringValue: chatId },
        ownerTgId: { stringValue: chatId }
      });

      await tgApi(token, 'sendMessage', {
        chat_id: chatId,
        text: ok
          ? `✅ <b>Archangiz Telegramga muvaffaqiyatli ulandi!</b>\n\nEndi do'stlaringiz savollarga javob berishi bilanoq natijalari shu yerga keladi. 🎄✨`
          : `❌ Archaga ulashda xatolik yuz berdi. Saytdan qayta urinib ko'ring.`,
        parse_mode: 'HTML'
      });
    } else if (text.startsWith('/start')) {
      await tgApi(token, 'sendMessage', {
        chat_id: chatId,
        text: `🎄 <b>QorYulduz botiga xush kelibsiz!</b>\n\nO'z archangizni yarating, missiyalarni bajarib ❄️ tangalar yig'ing va <b>@qoryulduz</b> magazinimizda Telegram Stars & Premium xizmatlaridan foydalaning!`,
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: `🎄 O'z archamni yaratish`,
                web_app: { url: `https://qoryulduz.vercel.app/` }
              }
            ],
            [
              {
                text: `⭐ QorYulduz Magazin (@qoryulduz)`,
                url: `https://t.me/qoryulduz`
              }
            ]
          ]
        }
      });
    }
  }

  return res.status(200).json({ ok: true });
};

async function buildTreesListView(baseDocUrl) {
  const res = await fetch(`${baseDocUrl}?pageSize=25`);
  if (!res.ok) {
    return {
      text: `❌ Bazadan archalarni olishda xatolik yuz berdi.`,
      keyboard: [[{ text: '🔄 Qayta urinish', callback_data: 'adm:list' }]]
    };
  }
  const data = await res.json();
  const docs = data.documents || [];

  if (docs.length === 0) {
    return {
      text: `🛠 <b>QorYulduz — Shaxsiy Boshqaruv Paneli</b>\n\nHozircha bazada archa topilmadi.`,
      keyboard: [[{ text: '🔄 Yangilash', callback_data: 'adm:list' }]]
    };
  }

  const keyboard = [];
  docs.forEach((doc) => {
    const id = doc.name.split('/').pop();
    const f = doc.fields || {};
    const owner = f.creatorName?.stringValue || f.ownerName?.stringValue || 'Archa';
    const count = (f.ornaments?.arrayValue?.values || []).length;
    const statusIcon = f.isOpen?.booleanValue !== false ? '🟢' : '🔴';
    keyboard.push([
      { text: `${statusIcon} ${owner} (${count} ta javob)`, callback_data: `adm:t:${id}` }
    ]);
  });
  keyboard.push([{ text: '🔄 Ro‘yxatni yangilash', callback_data: 'adm:list' }]);

  return {
    text: `🛠 <b>QorYulduz — Shaxsiy Boshqaruv Paneli</b>\n\nJami archalar: <b>${docs.length} ta</b>\nSozlash uchun kerakli archani tanlang:`,
    keyboard
  };
}

async function buildTreeDetailView(baseDocUrl, treeId) {
  const res = await fetch(`${baseDocUrl}/${encodeURIComponent(treeId)}`);
  if (!res.ok) {
    return {
      text: `❌ Archa topilmadi (ID: ${escapeHtml(treeId)})`,
      keyboard: [[{ text: '⬅️ Orqaga', callback_data: 'adm:list' }]]
    };
  }

  const doc = await res.json();
  const f = doc.fields || {};
  const owner = f.creatorName?.stringValue || f.ownerName?.stringValue || "Noma'lum";
  const isOpen = f.isOpen?.booleanValue !== false;
  const showLb = f.showLeaderboard?.booleanValue !== false;
  const tgConnected = Boolean(f.telegramChatId?.stringValue || f.ownerTgId?.stringValue);
  const topperMap = { star: '⭐ Yulduz', snow: '❄️ Qor parchasi', crown: '👑 Oltin toj', crystal: '💎 Kristall' };
  const topperLabel = topperMap[f.topper?.stringValue || 'star'] || '⭐ Yulduz';
  const ornaments = f.ornaments?.arrayValue?.values || [];
  const qCount = (f.questions?.arrayValue?.values || []).length;

  let text = `🎄 <b>${escapeHtml(owner)} — Archa sozlamalari</b>\n\n`;
  text += `🔗 <b>Telegram silka:</b> https://t.me/qoryulduz_bot?start=t_${escapeHtml(treeId)}\n`;
  text += `❓ <b>Savollar soni:</b> ${qCount} ta\n`;
  text += `👥 <b>Javob berganlar:</b> ${ornaments.length} ta do'st\n`;
  text += `🚦 <b>Test holati:</b> ${isOpen ? '🟢 Ochiq' : '🔴 Yopiq'}\n`;
  text += `🏆 <b>Reyting:</b> ${showLb ? '👁️ Hammaga ko‘rinadi' : '🙈 Yashirin'}\n`;
  text += `✨ <b>Archa uchi:</b> ${topperLabel}\n`;
  text += `📲 <b>Egasi Telegrami:</b> ${tgConnected ? '✅ Ulangan' : '❌ Ulanmagan'}`;

  const keyboard = [
    [{ text: `📋 Javoblarni ko'rish (${ornaments.length})`, callback_data: `adm:res:${treeId}` }],
    [
      { text: isOpen ? '🔴 Testni Yopish' : '🟢 Testni Ochish', callback_data: `adm:open:${treeId}` },
      { text: showLb ? '🙈 Reytingni yashirish' : '👁️ Reytingni ochish', callback_data: `adm:lb:${treeId}` }
    ],
    [
      { text: '✨ Uchini almashtirish', callback_data: `adm:top:${treeId}` },
      { text: '📲 Telegramga ulash', callback_data: `adm:tg:${treeId}` }
    ],
    [{ text: '🧹 Archani tozalash (0 qilish)', callback_data: `adm:clr1:${treeId}` }],
    [
      { text: '🌐 Telegramda ochish', web_app: { url: `https://qoryulduz.vercel.app/?t=${treeId}` } },
      { text: '⬅️ Orqaga', callback_data: 'adm:list' }
    ]
  ];

  return { text, keyboard };
}

async function buildResultsView(baseDocUrl, treeId) {
  const res = await fetch(`${baseDocUrl}/${encodeURIComponent(treeId)}`);
  if (!res.ok) {
    return {
      text: `❌ Ma'lumot topilmadi.`,
      keyboard: [[{ text: '⬅️ Orqaga', callback_data: `adm:t:${treeId}` }]]
    };
  }

  const doc = await res.json();
  const f = doc.fields || {};
  const owner = f.creatorName?.stringValue || f.ownerName?.stringValue || 'Archa';
  const ornaments = f.ornaments?.arrayValue?.values || [];

  let text = `📋 <b>${escapeHtml(owner)} — Do'stlar natijalari</b>\n\n`;
  if (ornaments.length === 0) {
    text += `Hozircha hech kim savollarga javob bermagan.`;
  } else {
    ornaments.slice(-20).reverse().forEach((item, idx) => {
      const of = item.mapValue?.fields || {};
      const name = of.guestName?.stringValue || of.name?.stringValue || "Noma'lum";
      const score = Number(of.score?.integerValue ?? of.score?.doubleValue ?? 0);
      const total = Number(of.total?.integerValue ?? of.total?.doubleValue ?? 0);
      const wish = of.wish?.stringValue || '';
      text += `${idx + 1}. <b>${escapeHtml(name)}</b> — ${total} tadan ${score} ta\n`;
      if (wish) text += `   💌 <i>"${escapeHtml(wish)}"</i>\n`;
    });
  }

  return {
    text,
    keyboard: [[{ text: '⬅️ Archa sozlamalariga qaytish', callback_data: `adm:t:${treeId}` }]]
  };
}

async function patchTreeFields(baseDocUrl, treeId, fieldsObj) {
  const queryParams = Object.keys(fieldsObj)
    .map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`)
    .join('&');
  const patchUrl = `${baseDocUrl}/${encodeURIComponent(treeId)}?${queryParams}`;
  const res = await fetch(patchUrl, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: fieldsObj })
  });
  return res.ok;
}

async function tgApi(token, method, payload) {
  await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
