import { UploadCloudIcon } from "lucide-react"
import { AnimatedRefreshIcon, AnimatedTrashIcon } from "@/components/ui/motion/animated-icons"
import { useMarket, type Source } from "@/components/templates/use-market"
import { MarketStatus } from "@/components/templates/market-detail"
import { MarketCards } from "@/components/templates/market-cards"
import { PublishMarketDialog } from "@/components/templates/publish-market-dialog"
import type { MarketRef } from "@/lib/market-api"
import { useI18n } from "@/lib/i18n"
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip"
import { MetaText } from "@/components/ui/tag-meta"
import * as React from "react"
import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  BookOpenTextIcon,
  FolderGit2Icon,
  ListFilterIcon,
  SparklesIcon,
  StoreIcon,
  UsersIcon,
  XIcon,
} from "lucide-react"
import { BotAvatar } from "@/components/bot-avatar"
import { useModelCatalog } from "@/components/model-picker-popover"
import { TaskBotCreateDrawer } from "@/components/taskbot-create-drawer"
import { BlueprintApplyDialog } from "@/components/templates/blueprint-apply-dialog"
import {
  BotGroupMemberPrivilegeBadge,
  OrgBlueprintCard,
  RoleTemplateCard,
  TemplateSourceBadge,
} from "@/components/templates/template-cards"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from "@/components/ui/accordion"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { FilterSearch, CompactFilter } from "@/components/ui/compact-filter"
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { TrailSegmented } from "@/components/ui/trail-segmented"
import { toast } from "@/components/ui/toast"
import type { BotGroup, TaskBot } from "@/lib/gateway-api"
import { skillCenterApi } from "@/lib/skill-center-api"
import {
  collectBlueprintKnowledgeFiles,
  getExecutionModeLabel,
  getTemplateCategoryLabel,
  getWorkspaceRequirementLabel,
  getWorktreeModeLabel,
  isRecommendedSkillInstalled,
  normalizeInstalledSkillNames,
  TEMPLATE_CATEGORY_OPTIONS,
  TEMPLATES_CHANGED_EVENT,
  templatesApi,
  type BlueprintMissingSkillNotice,
  type OrgBlueprint,
  type OrgBlueprintSummary,
  type ReusableBotCandidate,
  type RoleTemplate,
  type RoleTemplateSummary,
  type TemplateCategoryFilter,
  type TemplateCounts,
  type TemplateLibraryTab,
  type TemplatesViewFocusRequest,
} from "@/lib/templates-api"
import {
  extractWorkplaceDeliverableBadges,
  matchesWorkplaceFocusFilter,
  WORKPLACE_FOCUS_FILTERS,
  type WorkplaceFocusFilterId,
} from "@/office/office-deliverable-format-helpers"
import { cn } from "@/lib/utils"

class TemplatesViewErrorBoundary extends React.Component<
  { children: React.ReactNode; onReset: () => void },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode; onReset: () => void }) {
    super(props)
    this.state = { hasError: false, message: "" }
  }

  static getDerivedStateFromError(error: unknown) {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : "页面内容渲染失败",
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-full flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <div className="text-sm font-medium text-foreground">人才市场暂时无法显示</div>
          <div className="max-w-md text-xs text-muted-foreground">{this.state.message}</div>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              this.setState({ hasError: false, message: "" })
              this.props.onReset()
            }}
          >
            重新加载
          </Button>
        </div>
      )
    }
    return this.props.children
  }
}

function SkillStatusPill({
  skillName,
  installedSet,
}: {
  skillName: string
  installedSet: Set<string>
}) {
  const installed = isRecommendedSkillInstalled(skillName, installedSet)
  return (
    <span
      title={installed ? "当前环境已安装该技能" : "当前环境未安装，组建后仍可正常使用"}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-mono text-[11px]",
        installed
          ? "border-success-border bg-success-soft/50 text-success-foreground"
          : "bg-muted/60 text-muted-foreground"
      )}
    >
      <span
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          installed ? "bg-success" : "bg-muted-foreground/50"
        )}
      />
      <span>{skillName}</span>
      {!installed && <span className="font-sans text-[10px] opacity-80">未安装</span>}
    </span>
  )
}

export function TemplatesView(props: {
  active?: boolean
  defaultScope?: "office"
  bots: TaskBot[]
  groups: BotGroup[]
  focusRequest?: TemplatesViewFocusRequest | null
  onOpenProviders?: () => void
  onRefreshGroups: (options?: { silent?: boolean }) => Promise<void>
  onRefreshBots: () => Promise<void>
  onAppliedBlueprintSelect: (
    groupId: string,
    missingSkills: BlueprintMissingSkillNotice[]
  ) => void
  onCreatedBotSelect: (botId: string, meta?: { missingSkills?: string[] }) => void
}) {
  const [resetTick, setResetTick] = React.useState(0)
  return (
    <TemplatesViewErrorBoundary onReset={() => setResetTick((t) => t + 1)}>
      <TemplatesViewInner key={resetTick} {...props} />
    </TemplatesViewErrorBoundary>
  )
}

function TemplatesViewInner({
  active = true,
  defaultScope,
  bots,
  groups,
  focusRequest,
  onOpenProviders,
  onRefreshGroups,
  onRefreshBots,
  onAppliedBlueprintSelect,
  onCreatedBotSelect,
}: {
  active?: boolean
  defaultScope?: "office"
  bots: TaskBot[]
  groups: BotGroup[]
  focusRequest?: TemplatesViewFocusRequest | null
  onOpenProviders?: () => void
  onRefreshGroups: (options?: { silent?: boolean }) => Promise<void>
  onRefreshBots: () => Promise<void>
  onAppliedBlueprintSelect: (
    groupId: string,
    missingSkills: BlueprintMissingSkillNotice[]
  ) => void
  onCreatedBotSelect: (botId: string, meta?: { missingSkills?: string[] }) => void
}) {
  const catalog = useModelCatalog()
  const isOfficeMarket = defaultScope === "office"
  const [officeScope, setOfficeScope] = React.useState<"office" | "all">(
    isOfficeMarket ? "office" : "all"
  )
  const [workplaceFocus, setWorkplaceFocus] = React.useState<WorkplaceFocusFilterId>("all")
  const [activeTab, setActiveTab] = React.useState<TemplateLibraryTab>("blueprints")
  const [sourceFilter, setSourceFilter] = React.useState<Source>("builtin")
  const [categoryFilter, setCategoryFilter] = React.useState<TemplateCategoryFilter>("all")
  const [searchInput, setSearchInput] = React.useState("")
  const [debouncedQuery, setDebouncedQuery] = React.useState("")

  const { t } = useI18n()
  const kind = activeTab === "blueprints" ? "org_blueprint" : "role_template"
  const market = useMarket(active, kind, sourceFilter, categoryFilter, debouncedQuery)
  const [marketRole, setMarketRole] = React.useState<{ role: RoleTemplate; ref: MarketRef }>()
  const sorts = { popular: t("热门安装"), latest: t("最新发布") }
  const [blueprints, setBlueprints] = React.useState<OrgBlueprintSummary[]>([])
  const [blueprintCounts, setBlueprintCounts] = React.useState<TemplateCounts>({
    all: 0,
    builtin: 0,
    custom: 0,
  })
  const [roles, setRoles] = React.useState<RoleTemplateSummary[]>([])
  const [roleCounts, setRoleCounts] = React.useState<TemplateCounts>({
    all: 0,
    builtin: 0,
    custom: 0,
  })
  const [loadingList, setLoadingList] = React.useState(false)
  const [listError, setListError] = React.useState("")
  const [listNonce, setListNonce] = React.useState(0)

  const [selectedId, setSelectedId] = React.useState("")
  const [mobileDetailOpen, setMobileDetailOpen] = React.useState(false)
  const [installedSkills, setInstalledSkills] = React.useState<Set<string>>(() => new Set())

  const [loadingDetail, setLoadingDetail] = React.useState(false)
  const [detailError, setDetailError] = React.useState("")
  const [blueprintDetail, setBlueprintDetail] = React.useState<OrgBlueprint | null>(null)
  const [blueprintReusableBots, setBlueprintReusableBots] = React.useState<
    Record<string, ReusableBotCandidate>
  >({})
  const [roleDetail, setRoleDetail] = React.useState<RoleTemplate | null>(null)
  const [detailNonce, setDetailNonce] = React.useState(0)

  // 选用弹窗/抽屉状态
  const [applyDialogState, setApplyDialogState] = React.useState<{
    market?:MarketRef
    blueprint: OrgBlueprint
    reusableBots: Record<string, ReusableBotCandidate>
  } | null>(null)
  const [roleCreateOpen, setRoleCreateOpen] = React.useState(false)
  const [roleCreateDirty, setRoleCreateDirty] = React.useState(false)
  const [roleCreateDiscardAction, setRoleCreateDiscardAction] = React.useState<
    { type: "close" } | null
  >(null)
  const [roleCreateTemplateId, setRoleCreateTemplateId] = React.useState("")

  const [deleteTarget, setDeleteTarget] = React.useState<{
    kind: TemplateLibraryTab
    id: string
    name: string
  } | null>(null)
  const [deleting, setDeleting] = React.useState(false)

  const listReqSeqRef = React.useRef(0)
  const detailReqSeqRef = React.useRef(0)

  React.useEffect(() => {
    if (!focusRequest) return
    if (focusRequest.tab) setActiveTab(focusRequest.tab)
    setWorkplaceFocus("all")
    if (focusRequest.source) {
      if (focusRequest.source !== "builtin") setOfficeScope("all")
      setSourceFilter(focusRequest.source === "all" ? "builtin" : focusRequest.source)
    }
    if (focusRequest.selectedId) {
      setSelectedId(focusRequest.selectedId)
      setMobileDetailOpen(true)
    } else {
      setSelectedId("")
      setMobileDetailOpen(false)
    }
    setCategoryFilter("all")
    setSearchInput("")
    setDebouncedQuery("")
    setListNonce((n) => n + 1)
  }, [focusRequest])

  React.useEffect(() => {
    const onTemplatesChanged = () => {
      setListNonce((n) => n + 1)
      setDetailNonce((n) => n + 1)
    }
    window.addEventListener(TEMPLATES_CHANGED_EVENT, onTemplatesChanged)
    return () => window.removeEventListener(TEMPLATES_CHANGED_EVENT, onTemplatesChanged)
  }, [])

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim())
    }, 220)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  React.useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    void skillCenterApi
      .listSkills()
      .then((res) => {
        if (!controller.signal.aborted) {
          setInstalledSkills(normalizeInstalledSkillNames(res?.items))
        }
      })
      .catch(() => {})
    return () => controller.abort()
  }, [active])

  React.useEffect(() => {
    if (!active || sourceFilter === "community" || sourceFilter === "mine") return
    const controller = new AbortController()
    const seq = ++listReqSeqRef.current
    setLoadingList(true)
    setListError("")

    const query = {
      source: sourceFilter,
      category: categoryFilter,
      ...(isOfficeMarket && officeScope === "office" ? { domain: "office" as const } : {}),
      ...(isOfficeMarket && officeScope === "all" ? { includeAll: true } : {}),
      q: debouncedQuery || undefined,
    }

    const requestPromise =
      activeTab === "blueprints"
        ? templatesApi.listBlueprints(query, controller.signal).then((res) => {
            if (controller.signal.aborted || seq !== listReqSeqRef.current) return
            const items = Array.isArray(res?.blueprints) ? res.blueprints : []
            setBlueprints(items)
            setBlueprintCounts(res?.counts ?? { all: items.length, builtin: 0, custom: 0 })
            setSelectedId((prev) => {
              if (prev && items.some((item) => item.id === prev)) return prev
              return items[0]?.id ?? ""
            })
          })
        : templatesApi.listRoles(query, controller.signal).then((res) => {
            if (controller.signal.aborted || seq !== listReqSeqRef.current) return
            const items = Array.isArray(res?.roles) ? res.roles : []
            setRoles(items)
            setRoleCounts(res?.counts ?? { all: items.length, builtin: 0, custom: 0 })
            setSelectedId((prev) => {
              if (prev && items.some((item) => item.id === prev)) return prev
              return items[0]?.id ?? ""
            })
          })

    void requestPromise
      .catch((err) => {
        if (controller.signal.aborted || seq !== listReqSeqRef.current) return
        setListError(err instanceof Error ? err.message : "专家列表加载失败")
      })
      .finally(() => {
        if (seq === listReqSeqRef.current) {
          setLoadingList(false)
        }
      })

    return () => controller.abort()
  }, [active, activeTab, sourceFilter, categoryFilter, debouncedQuery, listNonce, isOfficeMarket, officeScope])

  React.useEffect(() => {
    if (!active || market.remote || !selectedId) {
      setBlueprintDetail(null)
      setBlueprintReusableBots({})
      setRoleDetail(null)
      setDetailError("")
      return
    }

    const controller = new AbortController()
    const seq = ++detailReqSeqRef.current
    setLoadingDetail(true)
    setDetailError("")

    const loadPromise =
      activeTab === "blueprints"
        ? templatesApi.getBlueprint(selectedId, controller.signal).then((res) => {
            if (controller.signal.aborted || seq !== detailReqSeqRef.current) return
            setBlueprintDetail(res.blueprint)
            setBlueprintReusableBots(res.reusableBots ?? {})
            setRoleDetail(null)
          })
        : templatesApi.getRole(selectedId, controller.signal).then((res) => {
            if (controller.signal.aborted || seq !== detailReqSeqRef.current) return
            setRoleDetail(res.role)
            setBlueprintDetail(null)
            setBlueprintReusableBots({})
          })

    void loadPromise
      .catch((err) => {
        if (controller.signal.aborted || seq !== detailReqSeqRef.current) return
        setDetailError(err instanceof Error ? err.message : "详情加载失败")
      })
      .finally(() => {
        if (seq === detailReqSeqRef.current) {
          setLoadingDetail(false)
        }
      })

    return () => controller.abort()
  }, [active, activeTab, selectedId, detailNonce,market.remote])

  const recentWorkspaces = React.useMemo(() => {
    const seen = new Set<string>()
    const list: string[] = []
    for (const item of [...groups, ...bots]) {
      const ws = item.workspacePath?.trim()
      if (!ws || seen.has(ws)) continue
      seen.add(ws)
      list.push(ws)
      if (list.length >= 6) break
    }
    return list
  }, [groups, bots])

  const visibleBlueprints = React.useMemo(
    () =>
      isOfficeMarket && officeScope === "office"
        ? blueprints.filter((item) => matchesWorkplaceFocusFilter(item, workplaceFocus))
        : blueprints,
    [blueprints, isOfficeMarket, officeScope, workplaceFocus]
  )
  const visibleRoles = React.useMemo(
    () =>
      isOfficeMarket && officeScope === "office"
        ? roles.filter((item) => matchesWorkplaceFocusFilter(item, workplaceFocus))
        : roles,
    [roles, isOfficeMarket, officeScope, workplaceFocus]
  )
  const activeItems = activeTab === "blueprints" ? visibleBlueprints : visibleRoles
  const activeCounts = activeTab === "blueprints" ? blueprintCounts : roleCounts

  const handleSelectItem = (id: string) => {
    setSelectedId(id)
    setMobileDetailOpen(true)
  }

  const handleListKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (activeItems.length === 0) return
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
    event.preventDefault()
    const currentIndex = activeItems.findIndex((item) => item.id === selectedId)
    const nextIndex =
      event.key === "ArrowDown"
        ? currentIndex < 0
          ? 0
          : (currentIndex + 1) % activeItems.length
        : currentIndex <= 0
          ? activeItems.length - 1
          : currentIndex - 1
    const next = activeItems[nextIndex]
    if (next) setSelectedId(next.id)
  }

  const handleResetFilters = () => {
    setWorkplaceFocus("all")
    setSelectedId("")
    setSourceFilter("builtin")
    setMobileDetailOpen(false)
    setCategoryFilter("all")
    setSearchInput("")
    setDebouncedQuery("")
  }

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    try {
      if (deleteTarget.kind === "blueprints") {
        await templatesApi.deleteBlueprint(deleteTarget.id)
      } else {
        await templatesApi.deleteRole(deleteTarget.id)
      }
      toast.add({ title: `已删除「${deleteTarget.name}」`, type: "success" })
      setDeleteTarget(null)
      setSelectedId("")
      setMobileDetailOpen(false)
      setListNonce((n) => n + 1)
    } catch (err) {
      toast.add({
        title: "删除失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setDeleting(false)
    }
  }

  const openRoleCreateFromDetail = (roleId: string) => {
    setMarketRole(undefined)
    setRoleCreateTemplateId(roleId)
    setRoleCreateDiscardAction(null)
    setRoleCreateOpen(true)
  }

  const requestCloseRoleCreate = () => {
    if (roleCreateDirty) {
      setRoleCreateDiscardAction({ type: "close" })
    } else {
      setRoleCreateOpen(false)
    }
  }

  function publishButton(id: string) {
    const button = (
      <Button
        variant="secondary"
        size="sm"
        disabled={!market.mine}
        onClick={() => market.publish(id)}
      >
        <UploadCloudIcon />
        {t(market.existing(id) ? "发布新版本" : "推送到社区")}
      </Button>
    )
    return market.offline ? (
      <Tooltip>
        <TooltipTrigger render={<span tabIndex={0} />}>{button}</TooltipTrigger>
        <TooltipContent>{t("未连接社区服务，暂无法推送")}</TooltipContent>
      </Tooltip>
    ) : (
      button
    )
  }
  const sources = ["builtin", "custom", "community", "mine"] as const
  const labels = {
    builtin: t("官方内置"),
    custom: t("本地自定义"),
    community: t("社区市场"),
    mine: t("我的发布"),
  }
  const counts = { ...activeCounts, community: market.count, mine: market.items.length }
  const featured = isOfficeMarket && officeScope === "office"
  const [directionOpen, setDirectionOpen] = React.useState(false)
  const directionRef = React.useRef<HTMLButtonElement>(null)
  const direction = featured ? workplaceFocus : categoryFilter
  const directions = React.useMemo(() => {
    if (!featured) return TEMPLATE_CATEGORY_OPTIONS.map(opt => ({ ...opt, count: null }))
    const items = activeTab === "blueprints" ? blueprints : roles
    return WORKPLACE_FOCUS_FILTERS.map(opt => ({
      ...opt, label: opt.id === "all" ? "全部方向" : opt.label,
      count: items.filter(item => matchesWorkplaceFocusFilter(item, opt.id)).length,
    }))
  }, [featured, activeTab, blueprints, roles])
  const directionLabel = t(directions.find(opt => opt.id === direction)?.label ?? "全部方向")
  const chooseDirection = (id: string) => {
    if (featured) setWorkplaceFocus(id as WorkplaceFocusFilterId)
    else setCategoryFilter(id as TemplateCategoryFilter)
    setSelectedId("")
    setMobileDetailOpen(false)
    setDirectionOpen(false)
  }
  const scopes = [{ value: "office", label: t("职场精选") }, { value: "all", label: t("全部市场") }]
  const chooseScope = (scope: string) => {
    setOfficeScope(scope === "office" ? "office" : "all")
    setSourceFilter("builtin")
    setWorkplaceFocus("all")
    setCategoryFilter("all")
    setSelectedId("")
    setMobileDetailOpen(false)
  }
  const chooseSource = (value: string) => {
    if (!value || value === sourceFilter) return
    if (featured) setOfficeScope("all")
    setSourceFilter(value as Source)
    setSelectedId("")
    setMobileDetailOpen(false)
  }
  const rejected = market.items.some(a => a.reviewStatus === "rejected")
  const hits = market.remote ? (sourceFilter === "mine" ? market.items.length : market.count) : activeItems.length
  const isCustomEmpty =
    sourceFilter === "custom" &&
    categoryFilter === "all" &&
    !debouncedQuery &&
    activeItems.length === 0

  return (
    <div className="relative flex h-full min-h-0 min-w-0 flex-1 overflow-hidden bg-background tonal-form">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="min-h-[52px] shrink-0 border-b border-border/70 px-4 py-2 md:px-6">
          <div className="flex min-h-[35px] flex-wrap items-center gap-2 max-md:justify-between md:gap-4">
            <div className="flex min-h-[35px] items-center gap-2">
              <span className="hidden size-8 items-center justify-center rounded-lg bg-primary/10 md:flex text-primary">
                <StoreIcon className="size-4" />
              </span>
              <h1 className="text-base font-semibold leading-[1.35] tracking-[-0.01em] text-foreground">{t("人才市场")}</h1>
            </div>

            <Tabs
              value={activeTab}
              onValueChange={(next) => {
                const tab = next as TemplateLibraryTab
                setActiveTab(tab)
                setSelectedId("")
                setMobileDetailOpen(false)
              }}
            >
              <TabsList className="h-8 max-md:h-12">
                <TabsTrigger value="blueprints" className="gap-1.5 text-xs">
                  <UsersIcon className="hidden size-3.5 md:block" />
                  {t("专家团队")}
                  {blueprintCounts.all > 0 && (
                    <span className="hidden text-[11px] opacity-75 tabular-nums md:inline">
                      {blueprintCounts.all}
                    </span>
                  )}
                </TabsTrigger>
                <TabsTrigger value="roles" className="gap-1.5 text-xs">
                  <SparklesIcon className="hidden size-3.5 md:block" />
                  {t("专家角色")}
                  {roleCounts.all > 0 && (
                    <span className="hidden text-[11px] opacity-75 tabular-nums md:inline">
                      {roleCounts.all}
                    </span>
                  )}
                </TabsTrigger>
              </TabsList>
            </Tabs>
            <div className="flex min-w-0 flex-1 items-center gap-1 max-md:basis-full md:ml-auto md:max-w-xs">
              <FilterSearch className="flex-1" value={searchInput} onChange={setSearchInput}
                label={t(activeTab === "blueprints" ? "搜索专家团队" : "搜索专家名称或技能")} />
          {market.remote && (
            <Button
              variant="ghost"
              size="icon-sm" className="max-md:size-11"
              disabled={market.reading}
              aria-label={t("刷新列表")}
              onClick={market.refresh}
            >
              <AnimatedRefreshIcon className={market.reading ? "animate-spin" : ""} />
            </Button>
          )}
            </div>
          </div>
        </header>

        <div className="flex min-h-[42px] shrink-0 flex-wrap items-center gap-1.5 border-b border-border/70 px-4 py-1 md:px-6">
          {isOfficeMarket && <>
            <CompactFilter className="md:hidden" label={t("市场范围")} value={officeScope} options={scopes} onChange={chooseScope} />
            <div className="hidden rounded-lg bg-muted p-0.5 md:flex">
              {scopes.map(opt => (
                <button key={opt.value} aria-pressed={officeScope === opt.value} onClick={() => chooseScope(opt.value)}
                  className="rounded-md px-2 py-1 text-xs aria-pressed:bg-card aria-pressed:font-semibold">{opt.label}</button>
              ))}
            </div>
          </>}
          <CompactFilter className="xl:hidden" label={t("来源")} value={sourceFilter} onChange={chooseSource}
            options={sources.map(value => ({ value, label: labels[value] + (value === "mine" && rejected ? " · " + t("已驳回") : "") }))} />
          <TrailSegmented
            aria-label={t("来源")}
            layoutId="templates-source-filter"
            size="xs"
            className="hidden xl:inline-flex"
            value={sourceFilter}
            onValueChange={chooseSource}
            options={sources.map((id) => ({
              value: id,
              label: (
                <span className="inline-flex items-center gap-1">
                  <span>{labels[id]}</span>
                  {!!counts[id] && <span className="tabular-nums opacity-70">{counts[id]}</span>}
                  {id === "mine" && rejected && (
                    <span aria-label={t("已驳回")} className="size-1.5 rounded-full bg-destructive" />
                  )}
                </span>
              ),
            }))}
          />
          <div className={cn("flex min-w-0 max-w-full items-center rounded-lg md:ml-auto", direction !== "all" && "bg-primary/10 text-primary")}>
            <Popover open={directionOpen} onOpenChange={setDirectionOpen}>
              <PopoverTrigger ref={directionRef} className="flex min-w-0 items-center gap-1 rounded-lg px-2 py-1 text-xs hover:bg-muted max-md:min-h-11">
                <ListFilterIcon className="size-3.5" />
                <span className="truncate">{directionLabel}</span>
              </PopoverTrigger>
              <PopoverContent align="end" className="flex w-72 max-w-[90vw] flex-row flex-wrap gap-2 p-3">
                {directions.map(opt => (
                  <button key={opt.id} aria-pressed={direction === opt.id} onClick={() => chooseDirection(opt.id)}
                    className="rounded-full bg-muted px-3 py-1.5 text-xs aria-pressed:bg-primary aria-pressed:text-primary-foreground max-md:min-h-11">
                    {t(opt.label)} {opt.count}
                  </button>
                ))}
              </PopoverContent>
            </Popover>
            {direction !== "all" && <button aria-label={t("清除筛选")} className="grid size-7 shrink-0 place-items-center max-md:size-11"
              onClick={() => { chooseDirection("all"); directionRef.current?.focus() }}><XIcon className="size-3.5" /></button>}
          </div>
          {sourceFilter === "community" && (
            <Select items={sorts} value={market.sort} onValueChange={(v) => v && market.sortBy(v)}>
              <SelectTrigger size="sm" className="max-w-full text-xs max-md:min-h-11">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(sorts).map(([id, label]) => (
                  <SelectItem key={id} value={id}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <span className="text-xs tabular-nums text-muted-foreground">{t("结果")} {hits}</span>
        </div>

      {market.remote && active && (
        <MarketCards
          key={market.key}
          query={market.query}
          own={sourceFilter === "mine"}
          mine={market.mine}
          offline={market.offline}
          loading={market.loading}
          refresh={market.refresh}
          changed={market.refresh}
          reset={handleResetFilters}
          builtin={handleResetFilters}
          skill={(name) => (
            <SkillStatusPill key={name} skillName={name} installedSet={installedSkills} />
          )}
          publish={market.publish}
          local={(id) => {
            setActiveTab(kind === "org_blueprint" ? "blueprints" : "roles")
            handleResetFilters()
            setOfficeScope("all")
            setSourceFilter("custom")
            handleSelectItem(id)
            setListNonce((n) => n + 1)
          }}
          apply={(item, ref) => {
            if ("members" in item.payload)
              setApplyDialogState({
                blueprint: { ...item.payload, id: item.localId, defaultWorktreeMode: "isolated" },
                reusableBots: {},
                market: ref,
              })
            else {
              setMarketRole({ role: { ...item.payload, id: item.localId }, ref })
              setRoleCreateTemplateId("")
              setRoleCreateOpen(true)
            }
          }}
        />
      )}
      {!market.remote && (
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* 左栏卡片列表 */}
        <div
          tabIndex={0}
          onKeyDown={handleListKeyDown}
          className={cn(
            "min-h-0 flex-col border-border/85 outline-none md:flex md:w-[44%] md:border-r lg:w-[48%]",
            mobileDetailOpen ? "hidden" : "flex flex-1 md:flex-none"
          )}
        >
          <ScrollArea className="min-h-0 flex-1">
            <div className="p-4">
              {loadingList ? (
                <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
                  {Array.from({ length: 4 }).map((_, index) => (
                    <Skeleton key={index} className="h-[178px] rounded-xl" />
                  ))}
                </div>
              ) : listError ? (
                <div className="flex flex-col items-center gap-2 rounded-xl bg-destructive-soft/40 p-6 text-center text-xs text-destructive-foreground">
                  <span>{listError}</span>
                  <Button size="xs" variant="secondary" onClick={() => setListNonce((n) => n + 1)}>
                    重试
                  </Button>
                </div>
              ) : activeItems.length === 0 ? (
                <Empty className="tonal-surface border-0 py-14">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <StoreIcon />
                    </EmptyMedia>
                    <EmptyTitle className="text-sm">
                      {isCustomEmpty ? "还没有保存自定义配置" : "未找到匹配专家"}
                    </EmptyTitle>
                    {isCustomEmpty && (
                      <EmptyDescription className="text-xs">
                        可从现有智能体或协作群设置保存常用配置
                      </EmptyDescription>
                    )}
                  </EmptyHeader>
                  {!isCustomEmpty && <>
                    <span className="max-w-full truncate text-xs">{[featured ? scopes[0].label : labels[sourceFilter], directionLabel, debouncedQuery].filter(Boolean).join(" · ")}</span>
                    <Button size="sm" className="max-md:min-h-11" onClick={handleResetFilters}>{t("重置筛选")}</Button>
                  </>}
                </Empty>
              ) : activeTab === "blueprints" ? (
                <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
                  {visibleBlueprints.map((item) => (
                    <div key={item.id} className="flex flex-col gap-1.5">
                      <OrgBlueprintCard
                        marketStatus={item.source==="custom"?<MarketStatus item={market.existing(item.id)}/>:null}
                        blueprint={item}
                        selected={item.id === selectedId}
                        actionLabel="查看"
                        onSelect={() => handleSelectItem(item.id)}
                      />
                      {isOfficeMarket && officeScope === "office" && (
                        <div className="flex flex-wrap gap-1 px-1">
                          {extractWorkplaceDeliverableBadges(item).map((badge) => (
                            <span
                              key={badge}
                              className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground"
                            >
                              {badge}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
                  {visibleRoles.map((item) => (
                    <div key={item.id} className="flex flex-col gap-1.5">
                      <RoleTemplateCard
                        marketStatus={item.source==="custom"?<MarketStatus item={market.existing(item.id)}/>:null}
                        role={item}
                        variant="standard"
                        selected={item.id === selectedId}
                        onSelect={() => handleSelectItem(item.id)}
                      />
                      {isOfficeMarket && officeScope === "office" && (
                        <div className="flex flex-wrap gap-1 px-1">
                          {extractWorkplaceDeliverableBadges(item).map((badge) => (
                            <span
                              key={badge}
                              className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground"
                            >
                              {badge}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </ScrollArea>
        </div>

        {/* 右栏详情预览与动作 */}
        <div
          className={cn(
            "min-h-0 flex-1 flex-col overflow-hidden bg-muted/10 md:flex",
            mobileDetailOpen ? "flex" : "hidden"
          )}
        >
          <div className="flex shrink-0 items-center border-b border-border/70 px-3 py-2 md:hidden">
            <Button size="xs" variant="ghost" onClick={() => setMobileDetailOpen(false)}>
              <ArrowLeftIcon data-icon="inline-start" />
              返回列表
            </Button>
          </div>

          {!selectedId ? (
            <div className="flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground">
              选择左侧专家查看配置与选用
            </div>
          ) : loadingDetail ? (
            <div className="flex flex-1 flex-col gap-3 p-6">
              <Skeleton className="h-6 w-1/2" />
              <Skeleton className="h-4 w-5/6" />
              <Skeleton className="h-28 w-full rounded-xl" />
              <Skeleton className="h-28 w-full rounded-xl" />
            </div>
          ) : detailError ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-xs text-destructive-foreground">
              <span>{detailError}</span>
              <Button size="xs" variant="secondary" onClick={() => setDetailNonce((n) => n + 1)}>
                重新加载详情
              </Button>
            </div>
          ) : activeTab === "blueprints" && blueprintDetail ? (
            <>
              <ScrollArea className="min-h-0 flex-1">
                <div className="flex flex-col gap-4 p-6">
                  <div className="flex flex-col gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-semibold text-foreground">
                        {blueprintDetail.name}
                      </h2>
                      <TemplateSourceBadge source={blueprintDetail.source} />
                      <MetaText>{getTemplateCategoryLabel(blueprintDetail.category)}</MetaText>
                    </div>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {blueprintDetail.description}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1 rounded-md bg-card px-2 py-0.5">
                        <FolderGit2Icon className="size-3" />
                        {getWorkspaceRequirementLabel(blueprintDetail.requiresWorkspace)}
                      </span>
                      <span className="rounded-md bg-card px-2 py-0.5">
                        {getWorktreeModeLabel(blueprintDetail.defaultWorktreeMode)}
                      </span>
                      <span className="rounded-md bg-card px-2 py-0.5">
                        {blueprintDetail.orchestration?.autonomousEnabled
                          ? "允许成员自主接力"
                          : "按需人工确认"}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-col gap-2">
                    <div className="text-xs font-medium text-foreground">
                      成员分工（{(blueprintDetail.members ?? []).length} 位）
                    </div>
                    <div className="flex flex-col gap-2">
                      {(blueprintDetail.members ?? []).map((member, index) => (
                        <div
                          key={member.memberKey || `${member.handle}-${index}`}
                          className="flex flex-col gap-2 rounded-[var(--radius-xl)] bg-[var(--surface-l2)] p-3 shadow-[var(--rc-elev-l2)]"
                        >
                          <div className="flex items-start gap-2.5">
                            <BotAvatar
                              avatar={member.avatar}
                              seed={`${blueprintDetail.id}:${member.memberKey || index}`}
                              size="sm"
                              preferStatic
                              className="size-8 shrink-0 rounded-lg"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-xs font-medium text-foreground">
                                  {member.name}
                                </span>
                                <span className="font-mono text-[11px] text-muted-foreground">
                                  @{member.handle}
                                </span>
                                <BotGroupMemberPrivilegeBadge
                                  isLead={member.isLead}
                                  canWriteFiles={member.canWriteFiles}
                                />
                              </div>
                              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                                {member.focus}
                              </p>
                            </div>
                          </div>
                          {(member.recommendedSkills ?? []).length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5 pl-10">
                              {(member.recommendedSkills ?? []).map((skill) => (
                                <SkillStatusPill
                                  key={`${member.memberKey}:${skill}`}
                                  skillName={skill}
                                  installedSet={installedSkills}
                                />
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  {(blueprintDetail.orchestration?.guidelines ?? "").trim() && (
                    <Accordion defaultValue={["details"]}>
                      <AccordionItem value="details" className="tonal-surface rounded-xl px-3">
                        <AccordionTrigger>
                          <span>群协作规约</span>
                        </AccordionTrigger>
                        <AccordionContent className="mt-2 rounded-lg bg-card p-3 text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground">
                          {blueprintDetail.orchestration?.guidelines}
                        </AccordionContent>
                      </AccordionItem>
                    </Accordion>
                  )}

                  {(() => {
                    const knowledgeItems = collectBlueprintKnowledgeFiles(blueprintDetail)
                    if (knowledgeItems.length === 0) return null
                    return (
                      <div className="rounded-lg bg-card px-3 py-2 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                          <BookOpenTextIcon className="size-3.5" />
                          {`附带 ${knowledgeItems.length} 份参考文档`}
                        </span>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {knowledgeItems.map((file) => (
                            <MetaText key={`${file.memberName}:${file.path}`} className="font-mono">{`${file.memberName} · ${file.path}`}</MetaText>
                          ))}
                        </div>
                      </div>
                    )
                  })()}
                </div>
              </ScrollArea>

              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border/70 bg-card px-6 py-3">
                <div>
                  {blueprintDetail.source === "custom" && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-destructive hover:bg-destructive-soft/50 hover:text-destructive"
                      onClick={() =>
                        setDeleteTarget({
                          kind: "blueprints",
                          id: blueprintDetail.id,
                          name: blueprintDetail.name,
                        })
                      }
                    >
                      <AnimatedTrashIcon data-icon="inline-start" />
                      删除自定义
                    </Button>
                  )}
                </div>
                {blueprintDetail.source==="custom"&&publishButton(blueprintDetail.id)}
                <Button
                  size="sm"
                  onClick={() =>
                    setApplyDialogState({
                      blueprint: blueprintDetail,
                      reusableBots: blueprintReusableBots,
                    })
                  }
                >
                  一键组建
                  <ArrowUpRightIcon data-icon="inline-end" />
                </Button>
              </div>
            </>
          ) : activeTab === "roles" && roleDetail ? (
            <>
              <ScrollArea className="min-h-0 flex-1">
                <div className="flex flex-col gap-4 p-6">
                  <div className="flex items-start gap-3">
                    <BotAvatar
                      avatar={roleDetail.avatar}
                      seed={roleDetail.id}
                      size="lg"
                      preferStatic
                      className="size-11 shrink-0 rounded-xl"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-semibold text-foreground">
                          {roleDetail.name}
                        </h2>
                        {roleDetail.defaultHandle && (
                          <span className="font-mono text-xs text-muted-foreground">
                            @{roleDetail.defaultHandle}
                          </span>
                        )}
                        <BotGroupMemberPrivilegeBadge
                          isLead={roleDetail.defaultIsLead}
                          canWriteFiles={roleDetail.defaultCanWriteFiles}
                        />
                        <TemplateSourceBadge source={roleDetail.source} />
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                        {roleDetail.description}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                        <MetaText>
                          {[getTemplateCategoryLabel(roleDetail.category), getExecutionModeLabel(roleDetail.executionMode),
                            roleDetail.worktreeMode && getWorktreeModeLabel(roleDetail.worktreeMode)].filter(Boolean).join(" · ")}
                        </MetaText>
                      </div>
                    </div>
                  </div>

                  {(roleDetail.recommendedSkills ?? []).length > 0 && (
                    <div className="flex flex-col gap-1.5">
                      <span className="text-xs font-medium text-foreground">推荐技能</span>
                      <div className="flex flex-wrap gap-1.5">
                        {(roleDetail.recommendedSkills ?? []).map((skill) => (
                          <SkillStatusPill
                            key={skill}
                            skillName={skill}
                            installedSet={installedSkills}
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  {(roleDetail.identity ?? "").trim() && (
                    <div className="flex flex-col gap-1.5">
                      <span className="text-xs font-medium text-foreground">角色身份与职责</span>
                      <div className="rounded-lg bg-card p-3 text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground">
                        {roleDetail.identity}
                      </div>
                    </div>
                  )}

                  {(roleDetail.soul ?? "").trim() && (
                    <div className="flex flex-col gap-1.5">
                      <span className="text-xs font-medium text-foreground">工作原则</span>
                      <div className="rounded-lg bg-card p-3 text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground">
                        {roleDetail.soul}
                      </div>
                    </div>
                  )}

                  {(roleDetail.knowledgeFiles ?? []).length > 0 && (
                    <div className="rounded-lg bg-card px-3 py-2 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                        <BookOpenTextIcon className="size-3.5" />
                        {`附带 ${(roleDetail.knowledgeFiles ?? []).length} 份参考文档`}
                      </span>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {(roleDetail.knowledgeFiles ?? []).map((file) => (
                          <MetaText key={file.path} className="font-mono">{file.path}</MetaText>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </ScrollArea>

              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border/70 bg-card px-6 py-3">
                <div>
                  {roleDetail.source === "custom" && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-destructive hover:bg-destructive-soft/50 hover:text-destructive"
                      onClick={() =>
                        setDeleteTarget({
                          kind: "roles",
                          id: roleDetail.id,
                          name: roleDetail.name,
                        })
                      }
                    >
                      <AnimatedTrashIcon data-icon="inline-start" />
                      删除自定义
                    </Button>
                  )}
                </div>
                {roleDetail.source==="custom"&&publishButton(roleDetail.id)}
                <Button size="sm" onClick={() => openRoleCreateFromDetail(roleDetail.id)}>
                  选用角色
                  <ArrowUpRightIcon data-icon="inline-end" />
                </Button>
              </div>
            </>
          ) : null}
        </div>
      </div>)}
      </div>
      {market.target && market.mine && (
        <PublishMarketDialog
          kind={kind}
          localId={market.target}
          existing={market.existing(market.target)}
          preview={market.mine.defaultAuthorPreview}
          close={() => market.publish("")}
          done={() => {
            market.publish("")
            handleResetFilters()
            setOfficeScope("all")
            setSourceFilter("mine")
            market.refresh()
          }}
        />
      )}
      <BlueprintApplyDialog
        market={applyDialogState?.market}
        open={Boolean(applyDialogState)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setApplyDialogState(null)
        }}
        blueprint={applyDialogState?.blueprint}
        reusableBots={applyDialogState?.reusableBots}
        existingGroups={groups}
        allBotsCount={bots.length}
        recentWorkspaces={recentWorkspaces}
        onOpenProviders={onOpenProviders}
        onApplied={(result) => {
          void Promise.all([onRefreshGroups(), onRefreshBots()]).then(() => {
            onAppliedBlueprintSelect(result.group.id, result.missingSkills ?? [])
          })
        }}
      />

      <TaskBotCreateDrawer
        open={roleCreateOpen}
        catalog={catalog}
        recentWorkspaces={recentWorkspaces}
        market={marketRole}
        initialMode={marketRole?"manual":"template"}
        initialRoleTemplateId={roleCreateTemplateId}
        pendingDiscardAction={roleCreateDiscardAction}
        onDirtyChange={setRoleCreateDirty}
        onRequestClose={requestCloseRoleCreate}
        onCancelDiscardPrompt={() => setRoleCreateDiscardAction(null)}
        onConfirmDiscardPrompt={() => {
          setRoleCreateDiscardAction(null)
          setRoleCreateDirty(false)
          setRoleCreateOpen(false)
        }}
        onCreated={async (bot, meta) => {
          setRoleCreateDiscardAction(null)
          setRoleCreateDirty(false)
          setRoleCreateOpen(false)
          await onRefreshBots()
          onCreatedBotSelect(bot.id, meta)
        }}
      />

      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !deleting) setDeleteTarget(null)
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>删除自定义配置</AlertDialogTitle>
            <AlertDialogDescription>
              确定删除「{deleteTarget?.name}」？已创建的智能体或协作群不受影响，此操作无法撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deleting}
              onClick={(event) => {
                event.preventDefault()
                void handleConfirmDelete()
              }}
            >
              {deleting ? <Spinner /> : null}
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
