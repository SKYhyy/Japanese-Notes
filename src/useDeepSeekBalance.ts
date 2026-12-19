import { useCallback, useEffect, useRef, useState } from 'react'
import { getDeepSeekBalance, type DeepSeekBalance } from './ai'
import { errorMessage } from './errors'

export type DeepSeekBalanceState = {
  balance: DeepSeekBalance | null
  loading: boolean
  error: string
}

export function useDeepSeekBalance(apiKey: string, online: boolean) {
  const [state, setState] = useState<DeepSeekBalanceState>({
    balance: null,
    loading: false,
    error: '',
  })
  const requestRef = useRef<AbortController | null>(null)

  const refresh = useCallback(async () => {
    requestRef.current?.abort()
    if (!apiKey.trim()) {
      setState({ balance: null, loading: false, error: '' })
      return
    }
    if (!online) {
      setState((current) => ({
        balance: current.balance,
        loading: false,
        error: '当前离线，无法更新 DeepSeek 余额',
      }))
      return
    }

    const controller = new AbortController()
    requestRef.current = controller
    setState((current) => ({ ...current, loading: true, error: '' }))
    try {
      const balance = await getDeepSeekBalance(apiKey, controller.signal)
      if (!controller.signal.aborted) {
        setState({ balance, loading: false, error: '' })
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setState((current) => ({
          balance: current.balance,
          loading: false,
          error: errorMessage(error, '查询 DeepSeek 余额失败'),
        }))
      }
    }
  }, [apiKey, online])

  useEffect(() => {
    void refresh()
    if (!apiKey.trim() || !online) return
    const timer = window.setInterval(() => {
      void refresh()
    }, 60_000)
    return () => {
      window.clearInterval(timer)
      requestRef.current?.abort()
    }
  }, [apiKey, online, refresh])

  return { ...state, refresh }
}
