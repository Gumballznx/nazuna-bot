// Correções de conexão do WhatsApp aplicadas POR FORA do Baileys (sem mexer no node_modules).
// O mesmo arquivo é usado pelo Senna e pela Nazuna.
//
// 1) Versão do WhatsApp Web
//    fetchLatestBaileysVersion() só lê um número fixo no GitHub do Baileys (e cai na versão embutida se falhar).
//    Em 30/11–01/12/2026 o WhatsApp passou a recusar versões antigas (ex.: 2.3000.1043857760, a embutida na rc14)
//    com erro 405. Aqui usamos a versão AO VIVO do web.whatsapp.com, com o GitHub como reserva.
//
// 2) Recuperação de mensagens pendentes (offline catch-up) — Baileys #2954, correção #2926 (ainda não integrada)
//    Ao reconectar, o Baileys pede só UM lote de 100 itens pendentes. Se houver mais, o servidor segura o resto
//    E TAMBÉM as mensagens novas: o bot fica "online", consegue enviar, mas não recebe nada.
//    Aqui continuamos pedindo lotes (a cada 100 itens e a cada 10 s) até o servidor avisar que acabou.

const withTimeout = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))])

// Último recurso: versão aceita pelo WhatsApp em 04/12/2026 (a embutida nas rc do Baileys já foi recusada)
const FALLBACK_VERSION = [2, 3000, 1057393032]

/**
 * Descobre a versão do WhatsApp Web para anunciar na conexão.
 * @param baileys o módulo do Baileys já importado pelo bot (precisa de fetchLatestWaWebVersion/fetchLatestBaileysVersion)
 * @returns [2, 3000, N]
 */
export async function resolveWaVersion(baileys, log = console.log) {
    try {
        if (typeof baileys?.fetchLatestWaWebVersion === 'function') {
            const r = await withTimeout(baileys.fetchLatestWaWebVersion({}), 15000)
            if (r?.isLatest && Array.isArray(r.version)) {
                log(`📱 Versão do WhatsApp Web (ao vivo): ${r.version.join('.')}`)
                return r.version
            }
        }
    } catch (_) {}
    try {
        if (typeof baileys?.fetchLatestBaileysVersion === 'function') {
            const r = await withTimeout(baileys.fetchLatestBaileysVersion(), 15000)
            if (r?.isLatest && Array.isArray(r.version)) {
                log(`📱 Versão do WhatsApp Web (GitHub do Baileys, reserva): ${r.version.join('.')}`)
                return r.version
            }
        }
    } catch (_) {}
    log(`⚠️ Não consegui descobrir a versão do WhatsApp Web; usando a reserva fixa ${FALLBACK_VERSION.join('.')}.`)
    return FALLBACK_VERSION
}

/**
 * Faz o socket continuar pedindo os lotes de itens pendentes até o fim da recuperação.
 * Chame logo depois de criar o socket (makeWASocket). Pode ser chamado em cada reconexão (socket novo).
 */
export function applyOfflineCatchupFix(sock, log = console.log) {
    if (!sock?.ws || typeof sock.sendNode !== 'function' || sock.__offlineCatchupFix) return
    sock.__offlineCatchupFix = true

    let offlineStanzas = 0
    let offlineDone = false
    let closed = false
    let timer = null
    let batches = 1 // o próprio Baileys já pede o primeiro lote

    const stop = () => { if (timer) clearInterval(timer); timer = null }

    const requestBatch = async () => {
        if (closed || offlineDone) return
        offlineStanzas = 0
        batches++
        try {
            await sock.sendNode({ tag: 'ib', attrs: {}, content: [{ tag: 'offline_batch', attrs: { count: '100' } }] })
        } catch (_) {}
    }

    // Conta os itens pendentes que chegam (eles vêm com o atributo "offline")
    sock.ws.on('frame', frame => {
        if (offlineDone || frame instanceof Uint8Array || frame?.attrs?.offline === undefined) return
        offlineStanzas += 1
        if (offlineStanzas >= 100) void requestBatch()
    })

    // Início da recuperação: além do lote que o Baileys pede, insiste a cada 10 s até acabar
    sock.ws.on('CB:ib,,offline_preview', () => {
        if (closed || offlineDone) return
        stop()
        timer = setInterval(() => {
            if (closed || offlineDone) return stop()
            void requestBatch()
        }, 10_000)
    })

    // Fim da recuperação: o servidor volta a entregar as mensagens novas
    sock.ws.on('CB:ib,,offline', () => {
        if (!offlineDone && batches > 1) log(`📥 Mensagens pendentes recuperadas (${batches} lotes).`)
        offlineDone = true
        stop()
    })

    const onClose = () => { closed = true; stop() }
    sock.ws.on('close', onClose)
    sock.ev?.on?.('connection.update', u => { if (u?.connection === 'close') onClose() })
}
