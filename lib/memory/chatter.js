'use strict';
const CHATTER = /^(hi|hello|hey|yo|ok|okay|k|thx|thanks|thank you|在吗|在不在|在么|在|你好|您好|嗨|哈喽|哈啰|喂|好|好的|好滴|好嘞|好吧|行|行吧|可以|收到|知道了|明白|明白了|了解|谢谢|谢了|多谢|感谢|辛苦了|辛苦|嗯|嗯嗯|哦|哦哦|噢|对|是的|没事|没问题|晚安|早|早上好|哈+|呵+|👍|🙏|👌)$/i;
function isChatter(m) {
  if (!m || (m.attachments || []).length || (m.files || []).length) return false;
  const t = String(m.text || '').trim().replace(/[\s!！。.?？~～,，、…]+/g, '');
  return !!t && t.length <= 12 && CHATTER.test(t);
}
module.exports = { isChatter };
