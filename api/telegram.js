module.exports = async function handler(req, res) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const projectId = 'qoryulduz';

  if (!token) {
    return res.status(500).json({ ok: false, error: 'TELEGRAM_BOT_TOKEN topilmadi' });
  }

  // 1. Webhookni bir marta ulash: https://qoryulduz.vercel.app/api/telegram?setup=1
  if (req.method === 'GET' && req.query.setup === '1') {
    const host = req.headers.host;
    const webhookUrl = `https://${host}/api/telegram`;
    const tgRes = await fetch(
      `https://api.telegram.org/bot${token}/setWebhook?url=${encodeURIComponent(webhookUrl)}`
    );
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

  // 2. Do'st testni tugatganda archa egasiga Telegramdan xabar yuborish
  if (body.action === 'notify') {
    const { treeId, friendName, score, total, wish, details } = body;
    if (!treeId) {
      return res.status(400).json({ ok: false, error: 'treeId kerak' });
    }

    const docUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/trees/${encodeURIComponent(treeId)}`;
    const docRes = await fetch(docUrl);
    if (!docRes.ok) {
      return res.status(404).json({ ok: false, error: 'Archa topilmadi' });
    }

    const docData = await docRes.json();
    const chatId = docData.fields?.telegramChatId?.stringValue;
    if (!chatId) {
      return res.status(200).json({ ok: false, reason: 'Telegram ulanmagan' });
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

    await sendTelegramMessage(token, chatId, text);
    return res.status(200).json({ ok: true });
  }

  // 3. Telegram botga /start yuborilganda archa bilan bog'lash
  if (body.message && body.message.chat) {
    const chatId = String(body.message.chat.id);
    const text = (body.message.text || '').trim();

    if (text.startsWith('/start connect_')) {
      const treeId = text.replace('/start connect_', '').trim();
      const patchUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/trees/${encodeURIComponent(treeId)}?updateMask.fieldPaths=telegramChatId`;

      const patchRes = await fetch(patchUrl, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fields: {
            telegramChatId: { stringValue: chatId }
          }
        })
      });

      if (patchRes.ok) {
        await sendTelegramMessage(
          token,
          chatId,
          `✅ <b>Archangiz Telegramga muvaffaqiyatli ulandi!</b>\n\nEndi do'stlaringiz savollarga javob berishi bilanoq natijalari shu yerga keladi. 🎄✨`
        );
      } else {
        await sendTelegramMessage(
          token,
          chatId,
          `❌ Archaga ulashda xatolik yuz berdi. Saytdan qayta urinib ko'ring.`
        );
      }
    } else if (text.startsWith('/start')) {
      await sendTelegramMessage(
        token,
        chatId,
        `🎄 <b>QorYulduz botiga xush kelibsiz!</b>\n\nPastdagi <b>🎄 QorYulduz</b> tugmasini bosib o'z archangizni yarating yoki archangizning boshqaruv panelidan <b>"📲 Telegramga ulash"</b> tugmasini bosing.`
      );
    }
  }

  return res.status(200).json({ ok: true });
};

async function sendTelegramMessage(token, chatId, htmlText) {
  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: htmlText,
      parse_mode: 'HTML'
    })
  });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&')
    .replace(/</g, '<')
    .replace(/>/g, '>');
}
