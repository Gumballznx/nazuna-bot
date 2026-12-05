// Sub-bot no mesmo grupo do bot principal = respostas duplicadas.
// Enquanto o bot PRINCIPAL estiver conectado E dentro do grupo, os sub-bots ficam mudos nesse grupo (nem o dono é atendido por eles).
// Se o principal cair (ou não estiver no grupo), o sub-bot responde normalmente. No privado o sub-bot sempre funciona.
// connect.js guarda o socket principal em global.__nazuMainSock.

const cache = new Map() // grupo -> { inGroup, ts }
const TTL_IN = 5 * 60 * 1000
const TTL_OUT = 60 * 1000

const baseId = j => String(j || '').split(':')[0].split('@')[0]

export const mainIsOnline = main => {
    if (!main?.user) return false
    if (typeof main.ws?.isOpen === 'boolean') return main.ws.isOpen
    if (typeof main.ws?.socket?.readyState === 'number') return main.ws.socket.readyState === 1
    return true
}

async function mainInGroup(main, chat) {
    const hit = cache.get(chat)
    if (hit && Date.now() - hit.ts < (hit.inGroup ? TTL_IN : TTL_OUT)) return hit.inGroup
    let inGroup = false
    try {
        const meta = await Promise.race([main.groupMetadata(chat), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))])
        const me = [main.user?.id, main.user?.lid].filter(Boolean).map(baseId)
        inGroup = (meta?.participants || []).some(u => [u.id, u.jid, u.lid, u.phoneNumber].filter(Boolean).some(x => me.includes(baseId(x))))
    } catch { return false } // sem certeza: não cala o sub-bot
    cache.set(chat, { inGroup, ts: Date.now() })
    return inGroup
}

/** true = este sub-bot deve ignorar mensagens deste chat (o principal já atende o grupo). */
export async function subBotShouldStayQuiet(chatJid) {
    if (!String(chatJid || '').endsWith('@g.us')) return false
    const main = global.__nazuMainSock
    if (!main || !mainIsOnline(main)) return false
    return mainInGroup(main, chatJid)
}

export const _clearCache = () => cache.clear()
