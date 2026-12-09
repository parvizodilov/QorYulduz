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
      `https://api.telegram.org/bot${token}/setWebhook?url=${encodeURIComponent(webhookUrl)}&drop_pending_updates=true`
    );
    await fetch(`https://api.telegram.org/bot${token}/setMyCommands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        commands: [
          { command: 'start', description: '🎄 QorYulduz botini ishga tushirish' },
          { command: 'admin', description: '🛠 Shaxsiy boshqaruv paneli (faqat egasi)' }
        ]
      })
    });
    const data = await tgRes.json();
    const infoRes = await fetch(`https://api.telegram.org/bot${token}/getWebhookInfo`);
    const webhookInfo = await infoRes.json();
    return res.status(200).json({ ok: true, webhookUrl, telegram: data, webhookInfo });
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

  // 1.6 Foydalanuvchining haqiqiy referral soni va mukofot holatini olish
  if (body.action === 'get_user_stats') {
    const userId = String(body.userId || '').trim();
    if (!userId) {
      return res.status(200).json({ ok: true, refCount: 0, rewardClaimed: false });
    }
    const userDocUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/users/${encodeURIComponent(userId)}`;
    try {
      const uRes = await fetch(userDocUrl);
      if (!uRes.ok) {
        return res.status(200).json({ ok: true, refCount: 0, rewardClaimed: false });
      }
      const uData = await uRes.json();
      const uf = uData.fields || {};
      const invited = uf.invitedUsers?.arrayValue?.values || [];
      const rewardClaimed = Boolean(uf.rewardClaimed?.booleanValue);
      return res.status(200).json({ ok: true, refCount: invited.length, rewardClaimed });
    } catch (e) {
      return res.status(200).json({ ok: true, refCount: 0, rewardClaimed: false });
    }
  }

  // 1.65 Mini App ichidan ochilganda referalni zaxira tarzda qayd etish
  if (body.action === 'track_referral') {
    const refUid = String(body.refUid || '').trim();
    const friendId = String(body.friendId || '').trim();
    if (!refUid || !friendId || refUid === friendId) {
      return res.status(200).json({ ok: false });
    }
    const result = await registerReferralInvite(projectId, token, refUid, friendId);
    return res.status(200).json({ ok: true, ...result });
  }

  // 1.7 3 ta referral mukofotini (15 Stars yoki 3 000 so'm) talab qilish
  if (body.action === 'claim_referral_reward') {
    const userId = String(body.userId || '').trim();
    const userName = String(body.userName || 'Foydalanuvchi').trim();
    const rewardType = String(body.rewardType || 'stars').trim();
    const payoutDetails = String(body.payoutDetails || '').trim();
    const clientRefCount = Number(body.refCount || 0);

    if (!userId || !payoutDetails) {
      return res.status(400).json({ ok: false, error: "Ma'lumotlar to'liq emas" });
    }

    const userDocUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/users/${encodeURIComponent(userId)}`;
    let realRefCount = clientRefCount;
    let alreadyClaimed = false;

    try {
      const uRes = await fetch(userDocUrl);
      if (uRes.ok) {
        const uData = await uRes.json();
        const uf = uData.fields || {};
        const invited = uf.invitedUsers?.arrayValue?.values || [];
        if (invited.length > realRefCount) realRefCount = invited.length;
        alreadyClaimed = Boolean(uf.rewardClaimed?.booleanValue);
      }
    } catch (e) {}

    if (alreadyClaimed) {
      return res.status(200).json({ ok: false, error: 'Siz ushbu mukofotni allaqachon olgansiz!' });
    }
    if (realRefCount < 3) {
      return res.status(200).json({ ok: false, error: `Hozircha ${realRefCount}/3 ta do'st qo'shilgan.` });
    }

    await fetch(`${userDocUrl}?updateMask.fieldPaths=rewardClaimed&updateMask.fieldPaths=rewardChoice&updateMask.fieldPaths=payoutDetails`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: {
          rewardClaimed: { booleanValue: true },
          rewardChoice: { stringValue: rewardType },
          payoutDetails: { stringValue: payoutDetails }
        }
      })
    });

    const rewardLabel = rewardType === 'money' ? "💵 3 000 so'm pul" : '⭐ 15 Telegram Stars';
    if (adminId) {
      const adminMsg = `🎁 <b>Yangi Referral Mukofot So'rovi!</b>\n\n` +
        `👤 <b>Foydalanuvchi:</b> ${escapeHtml(userName)} (<code>${escapeHtml(userId)}</code>)\n` +
        `👥 <b>Taklif qilgan do'stlari:</b> ${realRefCount} ta\n` +
        `🏆 <b>Tanlagan mukofoti:</b> ${rewardLabel}\n` +
        `💳 <b>Qabul qilish manzili:</b> <code>${escapeHtml(payoutDetails)}</code>`;
      await tgApi(token, 'sendMessage', {
        chat_id: adminId,
        text: adminMsg,
        parse_mode: 'HTML'
      });
    }

    return res.status(200).json({ ok: true });
  }

  // 1.8 @qoryulduz kanaliga obuna bo'lganlikni tekshirish
  if (body.action === 'check_sub') {
    const userId = String(body.userId || '').trim();
    const channel = String(body.channel || '@qoryulduz').trim();
    if (!userId) {
      return res.status(200).json({ ok: true, subscribed: false });
    }
    try {
      const mRes = await fetch(
        `https://api.telegram.org/bot${token}/getChatMember?chat_id=${encodeURIComponent(channel)}&user_id=${encodeURIComponent(userId)}`
      );
      const mData = await mRes.json();
      const status = mData?.result?.status || '';
      const subscribed = ['creator', 'administrator', 'member', 'restricted'].includes(status);
      return res.status(200).json({ ok: true, subscribed, status });
    } catch (e) {
      return res.status(200).json({ ok: true, subscribed: false });
    }
  }

  // 2. Do'st testni tugatganda FAQAT savol tuzgan egasining Telegramiga yuborish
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

  // 3. Inline tugmalar bosilganda (Faqat ADMIN_CHAT_ID uchun)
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

  // 4. Oddiy matnli buyruqlar (/start, /admin, /id)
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
      if (refUid && refUid !== chatId) {
        await registerReferralInvite(projectId, token, refUid, chatId);
      }

      await tgApi(token, 'sendMessage', {
        chat_id: chatId,
        text: `🎁 <b>Do'stingiz sizni QorYulduzga taklif qildi!</b>\n\nIlovani oching, o'z archangizni yarating va missiyalarni bajarib mukofotlar yutib oling:`,
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: `🎄 QorYulduzni ochish`,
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
        text: `🎄 <b>QorYulduz botiga xush kelibsiz!</b>\n\nO'z archangizni yarating, do'stlaringizni sinab ko'ring va <b>Missiyalar</b> bo'limida 3 ta do'st taklif qilib <b>15 ⭐ Stars</b> yoki <b>3 000 so'm</b> mukofot yutib oling!`,
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: `🎄 O'z archamni yaratish`,
                web_app: { url: `https://qoryulduz.vercel.app/` }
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

async function registerReferralInvite(projectId, token, refUid, friendChatId) {
  const userDocUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/users/${encodeURIComponent(refUid)}`;
  try {
    const uRes = await fetch(userDocUrl);
    let existingList = [];
    if (uRes.ok) {
      const uData = await uRes.json();
      existingList = (uData.fields?.invitedUsers?.arrayValue?.values || []).map((v) => v.stringValue);
    }
    if (existingList.includes(friendChatId)) {
      return { added: false, count: existingList.length };
    }

    const updatedValues = [...existingList, friendChatId].map((idStr) => ({ stringValue: idStr }));
    const patchRes = await fetch(`${userDocUrl}?updateMask.fieldPaths=invitedUsers`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: {
          invitedUsers: { arrayValue: { values: updatedValues } }
        }
      })
    });
    if (!patchRes.ok) {
      return { added: false, count: existingList.length };
    }

    const newCount = updatedValues.length;
    if (/^\d+$/.test(refUid)) {
      await tgApi(token, 'sendMessage', {
        chat_id: refUid,
        text: newCount >= 3
          ? `🎉 <b>Tabriklaymiz! 3-do'stingiz ham qo'shildi (${newCount}/3)!</b>\n\nEndi ilovadagi <b>Missiyalar</b> bo'limiga kirib <b>15 ⭐ Stars</b> yoki <b>3 000 so'm</b> mukofotingizni olishingiz mumkin!`
          : `👥 <b>Yangi do'stingiz shaxsiy referalkangiz orqali qo'shildi!</b> (${newCount}/3)\n\nYana ${3 - newCount} ta do'st taklif qilsangiz <b>15 ⭐ Stars</b> yoki <b>3 000 so'm</b> olasiz!`,
        parse_mode: 'HTML'
      });
    }
    return { added: true, count: newCount };
  } catch (e) {
    return { added: false, count: 0 };
  }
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
