import { useState, useRef, useEffect } from 'react'
import ReactMarkdown from 'react-markdown'
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter'
import { oneDark } from 'react-syntax-highlighter/dist/esm/styles/prism'
import './index.css'

const API = 'http://localhost:3000/chat/stream'

interface Message {
  role: 'user' | 'ai'
  content: string
  thinking?: string
}

interface Session {
  id: string
  title: string
  messages: Message[]
}

function CollapsibleThinking({ text }: { text: string }) {
  const [open, setOpen] = useState(true)
  return (
    <div className="mb-3">
      <button onClick={() => setOpen(!open)}
        className="flex items-center gap-1.5 text-xs text-[#8b8b8b] hover:text-[#b0b0b0] transition-colors mb-2">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
          className={`transition-transform ${open ? 'rotate-90' : ''}`}>
          <polyline points="9 18 15 12 9 6" />
        </svg>
        <span>思考过程</span>
      </button>
      {open && (
        <div className="text-xs text-[#8b8b8b] whitespace-pre-wrap leading-relaxed border-l-2 border-[#3d3d3d] pl-4 py-1">
          {text}
        </div>
      )}
    </div>
  )
}

function App() {
  const [sessions, setSessions] = useState<Session[]>([])
  const [activeSid, setActiveSid] = useState<string | null>(null)
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [status, setStatus] = useState<'online' | 'error'>('online')
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null)
  const [pendingThinking, setPendingThinking] = useState('')

  const copyMessage = async (text: string, idx: number) => {
    await navigator.clipboard.writeText(text)
    setCopiedIdx(idx)
    setTimeout(() => setCopiedIdx(null), 2000)
  }

  const regenerate = (idx: number) => {
    if (!activeSid) return
    const session = sessions.find(s => s.id === activeSid)
    if (!session) return
    if (idx < 1) return
    const userMsg = session.messages[idx - 1]
    if (!userMsg || userMsg.role !== 'user') return
    // Keep messages up to (but not including) the AI reply at idx.
    // Discard everything from idx onward, then regenerate.
    const kept = session.messages.slice(0, idx)
    setSessions(prev => prev.map(s =>
      s.id === activeSid ? { ...s, messages: kept } : s
    ))
    send(userMsg.content)
  }
  const msgEnd = useRef<HTMLDivElement>(null)

  const activeSession = sessions.find(s => s.id === activeSid)

  useEffect(() => { msgEnd.current?.scrollIntoView({ behavior: 'smooth' }) }, [activeSession?.messages])

  const newChat = () => { setActiveSid(null) }
  const deleteSession = (id: string, e: React.MouseEvent) => {
    e.stopPropagation()
    setConfirmDelete(id)
  }
  const confirmDeleteSession = () => {
    if (!confirmDelete) return
    setSessions(prev => prev.filter(s => s.id !== confirmDelete))
    if (activeSid === confirmDelete) setActiveSid(null)
    setConfirmDelete(null)
  }

  const send = async (regenerateQuestion?: string) => {
    const q = regenerateQuestion || input.trim()
    if (!q || loading) return
    if (!regenerateQuestion) setInput('')

    const isRegen = !!regenerateQuestion
    const sid = activeSid || crypto.randomUUID().slice(0, 8)
    if (!activeSid) setActiveSid(sid)

    // When regenerating, user message already exists — don't append it again
    if (!isRegen) {
      const userMsg: Message = { role: 'user', content: q }
      setSessions(prev => {
        const existing = prev.find(s => s.id === sid)
        if (existing) {
          return prev.map(s => s.id === sid ? { ...s, messages: [...s.messages, userMsg] } : s)
        }
        return [...prev, { id: sid, title: q.slice(0, 30), messages: [userMsg] }]
      })
    }

    setLoading(true)
    setPendingThinking('')

    try {
      const body: Record<string, string> = { question: q }
      if (activeSid) body.session_id = activeSid
      const resp = await fetch(API, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
      const reader = resp.body!.getReader()
      const decoder = new TextDecoder()
      let buf = ''
      let thinking = ''
      let answer = ''
      let finalSid = sid

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buf += decoder.decode(value, { stream: true })
        const lines = buf.split('\n')
        buf = lines.pop() || ''
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue
          const data = JSON.parse(line.slice(6))
          if (data.type === 'thinking') {
            thinking += (thinking ? '\n' : '') + data.text
            setPendingThinking(thinking)
          } else if (data.type === 'answer') {
            answer += data.text
            // Replace pending thinking with actual AI message once answer starts
            if (!answer.slice(0, -data.text.length)) { // first chunk of answer
              setPendingThinking('')
            }
            setSessions(prev => {
              const session = prev.find(s => s.id === sid)
              if (!session) return prev
              const msgs = [...session.messages]
              const last = msgs[msgs.length - 1]
              if (last?.role === 'ai' && last.content === answer.slice(0, -data.text.length || undefined)) {
                msgs[msgs.length - 1] = { role: 'ai', content: answer, thinking }
              } else {
                // Check if the last message is already this AI message
                const lastIsStreaming = last?.role === 'ai' && answer.startsWith(last.content)
                if (lastIsStreaming) {
                  msgs[msgs.length - 1] = { ...msgs[msgs.length - 1], content: answer, thinking }
                } else {
                  msgs.push({ role: 'ai', content: answer, thinking })
                }
              }
              return prev.map(s => s.id === sid ? { ...s, messages: msgs } : s)
            })
          } else if (data.type === 'done') {
            finalSid = data.session_id || sid
            setSessions(prev => prev.map(s => s.id === sid ? { ...s, id: finalSid } : s))
          }
        }
      }
      if (!answer) {
        setSessions(prev => prev.map(s => {
          if (s.id !== sid) return s
          return { ...s, messages: [...s.messages, { role: 'ai', content: '（无响应）', thinking }] }
        }))
      }
      if (!activeSid && finalSid !== sid) setActiveSid(finalSid)
      setStatus('online')
    } catch (e: any) {
      setSessions(prev => prev.map(s => {
        if (s.id !== sid) return s
        return { ...s, messages: [...s.messages, { role: 'ai', content: `请求失败: ${e.message}` }] }
      }))
      setStatus('error')
    }
    setLoading(false)
    setPendingThinking('')
  }

return (
    <div className="h-screen bg-[#212121] text-[#ececec] flex font-sans">
      {/* Sidebar */}
      <aside className="w-64 bg-[#171717] border-r border-[#2d2d2d] flex flex-col shrink-0">
        <div className="p-4 border-b border-[#2d2d2d]">
          <h1 className="text-lg font-semibold text-[#4f6ef7]">Explore AI Agent</h1>
          <p className="text-xs text-[#8b8b8b] mt-1">代码库智能探索</p>
        </div>
        <div className="p-3">
          <button onClick={newChat} className="w-full py-2.5 bg-[#333] hover:bg-[#444] text-white rounded-lg text-sm font-medium transition-colors">
            + 新对话
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
          {sessions.map(s => (
            <div key={s.id} onClick={() => setActiveSid(s.id)}
              className={`group px-3 py-2.5 rounded-lg cursor-pointer text-sm transition-colors flex items-center gap-2
                ${s.id === activeSid ? 'bg-[#2d2d2d] text-white' : 'text-[#8b8b8b] hover:bg-[#252525]'}`}>
              <span className="truncate flex-1">{s.title}</span>
              <button onClick={e => deleteSession(s.id, e)}
                className="opacity-0 group-hover:opacity-100 hover:text-red-400 transition-opacity text-xs shrink-0">
                ✕
              </button>
            </div>
          ))}
        </div>
      </aside>

      {/* Main */}
      <main className="flex-1 flex flex-col min-w-0">
        <header className="px-6 py-3 flex items-center justify-between max-w-[900px] mx-auto w-full">
          <span className="text-sm text-[#8b8b8b] truncate">{activeSession?.title || '新对话'}</span>
          <span className={`text-xs px-2.5 py-1 rounded-full ${status === 'online' ? 'bg-[#30a46c]/15 text-[#30a46c]' : 'bg-[#e5484d]/15 text-[#e5484d]'}`}>
            {status === 'online' ? '在线' : '错误'}
          </span>
        </header>

        {/* Scroll container — flex-1 fills remaining height, only this scrolls */}
        <div className="flex-1 overflow-y-auto">
          <div className="max-w-[900px] mx-auto px-6 py-4 space-y-4">
          {!activeSession && (
            <div className="flex items-center justify-center h-full flex-col gap-3 text-[#8b8b8b]">
              <span className="text-5xl">🔍</span>
              <h2 className="text-xl">Explore AI Agent</h2>
              <p className="text-sm">输入问题，探索你的代码库</p>
            </div>
          )}

          {activeSession?.messages.map((m, i) => (
            <div key={i}>
              {m.role === 'ai' && m.thinking && (
                <CollapsibleThinking text={m.thinking} />
              )}
              <div className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'} animate-fadeIn`}>
                <div className={`max-w-[85%] px-4 py-3 rounded-xl text-sm leading-relaxed markdown-body
                  ${m.role === 'user'
                    ? 'bg-[#2d2d2d] rounded-br-sm'
                    : 'bg-[#1a1a1a] border border-[#2d2d2d] rounded-bl-sm'}`}
                >
                  {m.role === 'user' ? (
                    <span className="whitespace-pre-wrap">{m.content}</span>
                  ) : (
                    <ReactMarkdown
                      components={{
                        code({ className, children, ...props }) {
                          const match = /language-(\w+)/.exec(className || '')
                          const inline = !match
                          return !inline ? (
                            <SyntaxHighlighter style={oneDark} language={match[1]} PreTag="div" customStyle={{ borderRadius: 8, fontSize: 13, margin: '8px 0' }}>
                              {String(children).replace(/\n$/, '')}
                            </SyntaxHighlighter>
                          ) : (
                            <code className={className} {...props}>{children}</code>
                          )
                        }
                      }}
                    >
                      {m.content}
                    </ReactMarkdown>
                  )}
                </div>
              </div>
              {m.role === 'user' && (
                <div className="flex justify-end mt-1">
                  <button onClick={() => copyMessage(m.content, i)}
                    className="flex items-center gap-1 px-2 py-1 text-xs text-[#8b8b8b] hover:text-[#ececec] transition-colors rounded">
                    {copiedIdx === i ? (
                      <>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#30a46c" strokeWidth="2"><polyline points="20 6 9 17 4 12"/></svg>
                        <span className="text-[#30a46c]">已复制</span>
                      </>
                    ) : (
                      <>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg>
                        <span>复制</span>
                      </>
                    )}
                  </button>
                </div>
              )}
              {m.role === 'ai' && (
                <div className="flex justify-start mt-1 gap-1">
                  <button
                    onClick={() => copyMessage(m.content, i)}
                    className="flex items-center gap-1 px-2 py-1 text-xs text-[#8b8b8b] hover:text-[#ececec] transition-colors rounded"
                  >
                    {copiedIdx === i ? (
                      <>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#30a46c" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                        <span className="text-[#30a46c]">已复制</span>
                      </>
                    ) : (
                      <>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                          <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
                        </svg>
                        <span>复制</span>
                      </>
                    )}
                  </button>
                  {i === (activeSession?.messages.length ?? 0) - 1 && (
                    <button
                      onClick={() => regenerate(i)}
                      className="flex items-center gap-1 px-2 py-1 text-xs text-[#8b8b8b] hover:text-[#ececec] transition-colors rounded"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="1 4 1 10 7 10" />
                        <path d="M3.51 15a9 9 0 102.13-9.36L1 10" />
                      </svg>
                      <span>重新生成</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}

          {loading && !pendingThinking && !activeSession?.messages.slice(-1)[0]?.content && (
            <div className="flex justify-start">
              <div className="bg-[#1a1a1a] border border-[#2d2d2d] rounded-xl px-4 py-3 flex gap-1.5">
                <span className="w-2 h-2 bg-[#666] rounded-full animate-bounce" />
                <span className="w-2 h-2 bg-[#666] rounded-full animate-bounce [animation-delay:.2s]" />
                <span className="w-2 h-2 bg-[#666] rounded-full animate-bounce [animation-delay:.4s]" />
              </div>
            </div>
          )}
          {loading && pendingThinking && (
            <CollapsibleThinking text={pendingThinking} />
          )}
          <div ref={msgEnd} />
          </div>{/* inner max-w */}
        </div>{/* outer scroll */}

        <div className="p-4 max-w-[900px] mx-auto w-full">
          <div className="relative">
            <textarea
              value={input} onChange={e => setInput(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }}
              placeholder="输入问题..."
              rows={3}
              className="w-full bg-[#2d2d2d] border border-[#3d3d3d] rounded-2xl px-5 py-4 pr-12 text-sm resize-none outline-none focus:border-[#5a5a5a] transition-colors font-sans text-[#ececec] placeholder-[#6b6b6b]"
            />
            <button
              onClick={send}
              disabled={loading || !input.trim()}
              title={input.trim() ? '发送' : '请输入内容'}
              className={`absolute right-3 bottom-3 w-8 h-8 flex items-center justify-center rounded-full transition-all bg-[#4f6ef7]
                ${input.trim() && !loading
                  ? 'hover:bg-[#3d5bd9] cursor-pointer opacity-100'
                  : 'cursor-not-allowed opacity-40'}`}
            >
              {loading ? (
                <svg className="animate-spin" width="16" height="16" viewBox="0 0 24 24" fill="none">
                  <circle cx="12" cy="12" r="10" stroke="#888" strokeWidth="3" strokeDasharray="32" strokeLinecap="round" />
                </svg>
              ) : (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none"
                  stroke="#fff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="12" y1="20" x2="12" y2="4" />
                  <polyline points="5 11 12 4 19 11" />
                </svg>
              )}
            </button>
          </div>
        </div>
      </main>

      {/* Delete confirmation modal */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={() => setConfirmDelete(null)}>
          <div className="bg-[#212121] border border-[#3d3d3d] rounded-2xl p-6 w-80 shadow-2xl" onClick={e => e.stopPropagation()}>
            <h3 className="text-base font-medium mb-2">删除对话</h3>
            <p className="text-sm text-[#8b8b8b] mb-5">确定要删除这个对话吗？删除后无法恢复。</p>
            <div className="flex gap-3 justify-end">
              <button onClick={() => setConfirmDelete(null)} className="px-4 py-2 text-sm rounded-xl bg-[#333] hover:bg-[#444] transition-colors">取消</button>
              <button onClick={confirmDeleteSession} className="px-4 py-2 text-sm rounded-xl bg-[#e5484d] hover:bg-[#c73e43] text-white transition-colors">删除</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default App
