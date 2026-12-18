/**
 * 页签 UI 状态管理
 * 工具位置偏好跨会话保留，已打开的面板和激活顺序由各会话独立管理。
 */

import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type TerminalPanelPosition = "left" | "right" | "top" | "bottom"

export const terminalPanels = {
  monitor: { open: "isMonitorOpen", position: "monitorPosition", label: "ariaMonitor" },
  files: { open: "isFileManagerOpen", position: "fileManagerPosition", label: "ariaFileManager" },
  docker: { open: "isDockerOpen", position: "dockerPosition", label: "dockerPanelTitle" },
  scripts: { open: "isScriptsOpen", position: "scriptsPosition", label: "scriptLibraryTitle" },
  system: { open: "isSystemOpen", position: "systemPosition", label: "systemTools" },
  ai: { open: "isAiInputOpen", position: "aiPosition", label: "ariaAiAssistant" },
} as const
export type TerminalPanelKey = keyof typeof terminalPanels
export const terminalPanelKeys = Object.keys(terminalPanels) as TerminalPanelKey[]
type PanelPositions = Partial<Record<(typeof terminalPanels)[TerminalPanelKey]["position"], TerminalPanelPosition>>

interface TabUIState {
  recentPanels: TerminalPanelKey[]
  isDockerOpen: boolean
  isScriptsOpen: boolean
  isSystemOpen: boolean
  dockerPosition: TerminalPanelPosition
  scriptsPosition: TerminalPanelPosition
  systemPosition: TerminalPanelPosition
  isMonitorOpen: boolean
  isMobileMonitorOpen: boolean
  isFileManagerOpen: boolean
  isAiInputOpen: boolean
  monitorPosition: TerminalPanelPosition
  fileManagerPosition: TerminalPanelPosition
  aiPosition: TerminalPanelPosition
}

interface TabUIStoreState {
  panelPositions: PanelPositions
  // sessionId -> TabUIState
  tabStates: Map<string, TabUIState>

  // 获取页签状态（带默认值）
  getTabState: (sessionId: string) => TabUIState

  // 设置页签状态
  setTabState: (sessionId: string, state: Partial<TabUIState>) => void

  // 删除页签状态
  deleteTabState: (sessionId: string) => void

  // 清理会话，保留用户的位置偏好
  clearAll: () => void
}

const DEFAULT_TAB_STATE: TabUIState = {
  recentPanels: [],
  isDockerOpen: false,
  isScriptsOpen: false,
  isSystemOpen: false,
  dockerPosition: "bottom",
  scriptsPosition: "right",
  systemPosition: "bottom",
  isMonitorOpen: true,
  isMobileMonitorOpen: false,
  isFileManagerOpen: false,
  isAiInputOpen: false,
  monitorPosition: "left",
  fileManagerPosition: "right",
  aiPosition: "right",
}

const normalizeTabState = (positions: PanelPositions, state?: Partial<TabUIState>): TabUIState => ({
  ...DEFAULT_TAB_STATE,
  ...positions,
  ...state,
})

export const useTabUIStore = create<TabUIStoreState>()(
  persist(
    (set, get) => ({
      panelPositions: {},
      tabStates: new Map<string, TabUIState>(),

      getTabState: (sessionId: string) => {
        const { tabStates, panelPositions } = get()
        return tabStates.get(sessionId) ?? normalizeTabState(panelPositions)
      },

      setTabState: (sessionId: string, state: Partial<TabUIState>) => {
        set((store) => {
          const newStates = new Map(store.tabStates)
          const currentState = store.getTabState(sessionId)
          const next = { ...currentState, ...state }
          let panelPositions = store.panelPositions
          let activated: TerminalPanelKey | undefined
          for (const key of terminalPanelKeys) {
            const { open, position } = terminalPanels[key]
            const movedTo = state[position]
            if (movedTo) {
              panelPositions = { ...panelPositions, [position]: movedTo }
            } else if (state[open] && !currentState[open]) {
              // Switching tabs in an already open group must not move them.
              next[position] = panelPositions[position] ?? DEFAULT_TAB_STATE[position]
            }
            if (movedTo || state[open]) activated ??= key
          }
          if (activated) next.recentPanels = [activated, ...currentState.recentPanels.filter(key => key !== activated)]
          newStates.set(sessionId, next)
          return { tabStates: newStates, panelPositions }
        })
      },

      deleteTabState: (sessionId: string) => {
        set((store) => {
          const newStates = new Map(store.tabStates)
          newStates.delete(sessionId)
          return { tabStates: newStates }
        })
      },

      clearAll: () => {
        set({ tabStates: new Map() })
      },
    }),
    {
      name: 'tab-ui-storage',
      storage: {
        getItem: (name) => {
          const str = localStorage.getItem(name)
          if (!str) return null
          const parsed = JSON.parse(str)
          const panelPositions: PanelPositions = {}
          for (const key of terminalPanelKeys) {
            const { position } = terminalPanels[key]
            const saved = parsed.state?.panelPositions?.[position]
            if (saved === "left" || saved === "right" || saved === "top" || saved === "bottom") {
              panelPositions[position] = saved
            }
          }
          const tabStateEntries: Array<[string, TabUIState]> = Array.isArray(parsed.state?.tabStates)
            ? parsed.state.tabStates.map((entry: [string, Partial<TabUIState>]) => {
                const [sessionId, state] = entry
                return [sessionId, normalizeTabState(panelPositions, state)] as [string, TabUIState]
              })
            : []

          return {
            ...parsed,
            state: {
              ...parsed.state,
              panelPositions,
              tabStates: new Map(tabStateEntries),
            },
          }
        },
        setItem: (name, value) => {
          const serialized = {
            ...value,
            state: {
              ...value.state,
              tabStates: Array.from(value.state.tabStates.entries()),
            },
          }
          localStorage.setItem(name, JSON.stringify(serialized))
        },
        removeItem: (name) => localStorage.removeItem(name),
      },
    }
  )
)
