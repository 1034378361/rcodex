#include "board_ui_pixel.h"
#include "board_settings.h"
#include <stdio.h>
#include <string.h>

static const char *types[] = {"会话", "协作群", "智能体"};

static int pending(const board_ui_snapshot_t *s)
{
    int n = s->groups_pending_ask + s->groups_waiting_approval + s->waiting_approval + s->pending_input;
    return n == 0 && s->state == BOARD_UI_STATE_WAITING ? 1 : n;
}

static void compact(char *buf, int n)
{
    if (n >= 1000000) {
        snprintf(buf, 24, "%.1fM", n / 1000000.);
    } else if (n >= 1000) {
        snprintf(buf, 24, "%.1fK", n / 1000.);
    } else {
        snprintf(buf, 24, "%d", n);
    }
}

static void cost(char *buf, const board_ui_snapshot_t *s)
{
    double v = s->today_estimated_cost_usd;
    if (!s->has_today_cost) {
        snprintf(buf, 40, "Token");
    } else if (v > 0 && v < 0.0001) {
        snprintf(buf, 40, "<$0.0001");
    } else {
        snprintf(buf, 40, v > 0 && v < 1 ? "$%.4f" : "$%.2f", v);
    }
}

static lv_obj_t *metric(lv_obj_t *p, int x, int y, int w, int h, const char *key, const char *value,
                        const char *hint, int color)
{
    lv_obj_t *o = px_card(p, x, y, w, h, PX_CARD, PX_BORDER);
    px_box_r(o, 14, 15, 7, 7, color, 0, 4);
    px_label(o, 26, 8, w - 34, 22, TEXT, PX_TEXT_2, false, "%s", key);
    px_label(o, 8, (h - 36) / 2 + 2, w - 16, 36, TITLE, color, true, "%s", value);
    px_label(o, 8, h - 28, w - 16, 22, TEXT, PX_TEXT_3, true, "%s", hint);
    return o;
}

typedef struct {
    int kind, priority, color;
    const char *name, *summary;
    char badge[40];
    bool running;
} row_t;

static row_t overlay(const board_ui_overlay_item_t *o)
{
    const char *st = o->status;
    row_t r = {o->kind, 5, PX_TEXT_2, o->title, o->summary, "已完成", false};
    if (!strncmp(st, "waiting", 7) || !strncmp(st, "pending", 7) || !strcmp(st, "ask_user")) {
        r.priority = 0;
        r.color = PX_AMBER;
        strcpy(r.badge, !strcmp(st, "ask_user")      ? "待拍板"
                        : !strncmp(st, "pending", 7) ? "待输入"
                                                     : "待审批");
    } else if (!strcmp(st, "running") || !strcmp(st, "starting")) {
        r.priority = o->kind ? o->kind : 3;
        r.color = PX_GREEN;
        r.running = true;
        strcpy(r.badge, "运行中");
    } else if (!strcmp(st, "failed")) {
        r.color = PX_RED;
        strcpy(r.badge, "异常");
    } else if (!strcmp(st, "cancelled")) {
        strcpy(r.badge, "已取消");
    }
    return r;
}

static void draw_row(lv_obj_t *p, px_view_t *v, int y, const row_t *r, bool brief)
{
    int h = brief ? 52 : 90;
    int bg = r->priority == 0 ? PX_AMBER_BG : PX_CARD;
    int edge = r->priority == 0 ? PX_AMBER : PX_BORDER;
    lv_obj_t *o = px_box(p, 20, y, 680, h, bg, edge);
    px_bevel(o, 680, h);
    px_box(o, 0, 0, 3, h, r->priority == 0 ? PX_AMBER : r->running ? PX_GREEN : PX_BORDER_HI, 0);
    px_corners(o, 680, h, 6, r->priority == 0 ? PX_AMBER : r->running ? PX_GREEN : PX_CORNER);
    if (brief) {
        px_link(o, v, AGENTS);
    }
    if (r->running) {
        lv_obj_t *b = fx_beacon(o, 12, brief ? 17 : 12, PX_GREEN, true);
        px_track_beacon(v, b);
    } else {
        px_icon(o, 14, brief ? 18 : 14, r->kind, r->color);
    }
    px_label(o, 38, brief ? 13 : 10, 60, 24, TEXT, r->color, false, "%s", types[r->kind]);
    px_label(o, 102, brief ? 13 : 4, brief ? 168 : 408, brief ? 24 : 34, brief ? TEXT : TITLE, PX_TEXT_1,
             false, "%s", r->name);
    px_label(o, brief ? 276 : 18, brief ? 13 : 44, brief ? 256 : 644, brief ? 24 : 40, TEXT, PX_TEXT_2,
             false, "%s", r->summary);

    int badge_bg = r->running ? PX_GREEN_BG : r->priority == 0 ? PX_AMBER_BG : PX_ELEV;
    int badge_edge = r->running ? PX_GREEN : r->priority == 0 ? PX_AMBER : PX_BORDER_HI;
    lv_obj_t *badge = px_box_r(o, 540, brief ? 11 : 10, 124, 30, badge_bg, badge_edge, 15);
    if (r->running) {
        lv_obj_t *dots = fx_row_dots(badge, 12, 11, PX_GREEN);
        px_track_row_dots(v, dots);
        px_label(badge, 36, 4, 80, 22, TEXT, PX_GREEN, false, "%s", r->badge);
        v->has_running_fx = true;
    } else {
        px_label(badge, 4, 4, 116, 22, TEXT, r->color, true, "%s", r->badge);
    }
}

static void overview(lv_obj_t *p, px_view_t *v, bool idle)
{
    const board_ui_snapshot_t *s = v->data;
    bool offline = !s->gateway_online, err = offline || s->state == BOARD_UI_STATE_ERROR;
    int n = pending(s);
    bool running = !idle && !err && !n;
    int color = err ? PX_RED : n ? PX_AMBER : PX_GREEN;
    int hero_bg = err ? PX_RED_BG : n ? PX_AMBER_BG : running ? PX_GREEN_BG : PX_CARD;
    int hero_edge = err ? PX_RED : n ? PX_AMBER : running ? PX_GREEN : PX_BORDER;
    lv_obj_t *hero = px_box(p, 20, 12, 680, 228, hero_bg, hero_edge);
    px_bevel(hero, 680, 228);
    px_corners(hero, 680, 228, 14, idle ? PX_CORNER : color);
    if (!idle) {
        /* 活跃/待处理/告警态在 Hero 上下边缘叠加 2px 反向巡航流光，仅重绘边缘 2px 零额外负荷 */
        v->edge_top = fx_edge_runner(hero, 14, 0, 652, 2, color, false);
        v->edge_bot = fx_edge_runner(hero, 14, 226, 652, 2, color, true);
    }
    px_link(hero, v, s->auth_expired ? REPAIR : err ? SETTINGS : AGENTS);

    if (idle) {
        v->clock = px_clock(hero, s->clock_time);
        px_label(hero, 12, 144, 656, 24, TEXT, PX_TEXT_2, true, "%s  %s", s->clock_date, s->clock_weekday);
        px_label(hero, 12, 178, 656, 26, TEXT, PX_GREEN, true, "系统就绪 · 今日已完成 %d 项工作",
                 s->bots_today_tasks);
    } else {
        if (n && !err) {
            px_accent_bar(hero, 228, PX_AMBER);
        }
        const char *state =
            offline ? (s->auth_expired ? "授权失效" : "网关离线")
            : err   ? "任务执行异常"
            : n ? (!strcmp(s->focus_status, "ask_user") || (!s->focus_status[0] && s->groups_pending_ask)
                       ? "待拍板"
                   : s->waiting_approval + s->groups_waiting_approval ? "待审批"
                                                                      : "待输入")
                : "运行中";
        lv_obj_t *hb = fx_beacon(hero, 22, 25, color, running || n > 0);
        if (running || n > 0) {
            px_track_beacon(v, hb);
        }
        px_label(hero, 48, 17, 230, 36, TITLE, color, false, "%s", state);

        if (offline) {
            px_label(hero, 330, 23, 326, 24, TEXT, color, true, "上次同步  %s",
                     s->clock_time[0] ? s->clock_time : "--:--");
        } else if (n) {
            lv_obj_t *pill = px_box_r(hero, 514, 18, 144, 32, PX_AMBER_BG, PX_AMBER, 16);
            px_label(pill, 4, 5, 136, 22, TEXT, PX_AMBER, true, "待处理 %d 项", n);
        } else if (running) {
            int intensity = s->groups_active + s->bots_running + s->running;
            v->eq_bars = fx_eq_bars(hero, 590, 18, 68, 34, PX_GREEN, intensity);
            px_label(hero, 270, 23, 304, 24, TEXT, PX_TEXT_2, true, "%d 群 · %d 智能体 · %d 会话",
                     s->groups_active, s->bots_running, s->running);
            v->scan_bar = fx_scan_bar(hero, 20, 214, 640, 4, PX_GREEN);
            v->has_running_fx = true;
        }

        px_label(hero, 22, 62, 636, 36, TITLE, PX_TEXT_1, false, "%s",
                 s->title[0] ? s->title : types[s->focus_kind]);
        px_label(hero, 22, 102, 636, 66, TEXT, PX_TEXT_2, false, "%s", s->subtitle);
        if (s->auth_expired) {
            px_button(hero, v, REPAIR, 462, 162, 194, 46, PX_BRAND, "重新配对");
        } else {
            px_label(hero, 22, 176, 636, 26, TEXT, color, false, "%s",
                     err ? "前往连接设置 >"
                     : n ? "请在手机或工作台确认处理"
                         : "查看智能体详情 >");
        }
    }

    if (!s->overlay_count) {
        lv_obj_t *empty = px_card(p, 20, 254, 680, 172, PX_CARD, PX_BORDER);
        px_link(empty, v, AGENTS);
        px_label(empty, 12, 70, 656, 30, TEXT, PX_TEXT_2, true, "%s · %d 个协作群 / %d 位智能体",
                 offline                                                  ? "暂无缓存动态"
                 : n || s->running || s->bots_running || s->groups_active ? "查看任务动态"
                                                                          : "当前无活跃任务",
                 s->groups_total, s->bots_total);
    }
    for (int i = 0; i < s->overlay_count && i < 3; i++) {
        row_t r = overlay(&s->overlay_items[i]);
        draw_row(p, v, 252 + i * 60, &r, true);
    }

    char a[48], b[48], c[40];
    snprintf(a, sizeof a, "%d 群 · %d 位", s->groups_active, s->bots_running);
    snprintf(b, sizeof b, "%d 项", n ? n : s->bots_today_tasks);
    snprintf(c, sizeof c, "异常 %d", s->bots_today_failed);
    px_link(metric(p, 20, 444, 218, 114, "运行中", a, "协作群 / 智能体", PX_GREEN), v, AGENTS);
    px_link(metric(p, 251, 444, 218, 114, n ? "待处理" : "今日完成", b,
                   n                      ? "请及时确认"
                   : s->bots_today_failed ? c
                                          : "智能体",
                   n                      ? PX_AMBER
                   : s->bots_today_failed ? PX_RED
                                          : PX_TEXT_1),
            v, AGENTS);
    compact(a, s->today_tokens);
    cost(c, s);
    px_link(metric(p, 482, 444, 218, 114, "今日用量", a, c, PX_CYAN), v, USAGE);
}

static void agents(lv_obj_t *p, px_view_t *v)
{
    const board_ui_snapshot_t *s = v->data;
    char a[48], b[80];
    int n = pending(s);
    snprintf(a, sizeof a, "%d / %d", s->groups_active, s->groups_total);
    snprintf(b, sizeof b, "%d 位协作中", s->groups_workers);
    metric(p, 20, 10, 218, 94, "协作群", a, b, PX_GREEN);
    snprintf(a, sizeof a, "%d / %d", s->bots_running, s->bots_total);
    snprintf(b, sizeof b, "今日活跃 %d 位", s->bots_active_today);
    metric(p, 251, 10, 218, 94, "智能体", a, b, PX_GREEN);
    snprintf(a, sizeof a, "%d", n);
    snprintf(b, sizeof b, "拍板 %d 审批 %d 输入 %d", s->groups_pending_ask,
             s->waiting_approval + s->groups_waiting_approval, s->pending_input);
    metric(p, 482, 10, 218, 94, "待我处理", a, n ? b : "全部畅通", n ? PX_AMBER : PX_TEXT_2);

    lv_obj_t *seg = px_box_r(p, 20, 116, 680, 48, PX_CARD, PX_BORDER, 14);
    const char *filters[] = {"全部", "协作群", "智能体", "会话"};
    for (int i = 0; i < 4; i++) {
        bool active = (i == v->filter);
        lv_obj_t *btn = px_box(seg, 6 + i * 168, 5, 162, 38,
                               active ? PX_ACTIVE : PX_CARD, active ? PX_BORDER_HI : 0);
        if (active) {
            px_bevel(btn, 162, 38);
            px_corners(btn, 162, 38, 5, PX_BRAND);
        }
        px_link(btn, v, FILTER + i);
        px_label(btn, 4, 7, 154, 24, TEXT, active ? PX_TEXT_1 : PX_TEXT_2, true, "%s", filters[i]);
        if ((i == 0 && n) || (i == 1 && (s->groups_pending_ask || s->groups_waiting_approval)) ||
            (i == 3 && (s->pending_input || s->waiting_approval))) {
            px_box_r(btn, 142, 6, 8, 8, PX_AMBER, 0, 4);
        }
    }
    if (v->filter == 3) {
        px_label(p, 20, 174, 680, 26, TEXT, PX_TEXT_2, true,
                 "运行 %d   待处理 %d   可恢复 %d   失败 %d   已完成 %d", s->running,
                 s->pending_input + s->waiting_approval, s->resumable, s->failed, s->completed);
    }

    static row_t rows[BOARD_UI_TEAM_HIGHLIGHT_MAX + BOARD_UI_ACTIVE_BOT_MAX + BOARD_UI_OVERLAY_MAX];
    int count = 0;
    for (int i = 0; i < s->team_highlight_count; i++) {
        const board_ui_team_highlight_t *g = &s->team_highlights[i];
        bool wait = g->pending_ask || g->waiting_approval_count;
        row_t r = {1,
                   wait ? 0 : g->active_count ? 1 : 5,
                   wait ? PX_AMBER : g->active_count ? PX_GREEN : PX_TEXT_2,
                   g->name, g->summary, "待命", !wait && g->active_count > 0};
        if (g->pending_ask) {
            strcpy(r.badge, "待拍板");
        } else if (wait) {
            snprintf(r.badge, sizeof r.badge, "待审批 %d", g->waiting_approval_count);
        } else if (g->active_count) {
            snprintf(r.badge, sizeof r.badge, "%d 人协作", g->active_count);
        }
        rows[count++] = r;
    }
    for (int i = 0; i < s->active_bot_count; i++) {
        const board_ui_active_bot_t *bot = &s->active_bots[i];
        row_t r = {2,
                   bot->running ? 2 : 5,
                   bot->running ? PX_GREEN : bot->today_failed ? PX_RED : PX_TEXT_2,
                   bot->name, bot->action, "运行中", bot->running};
        if (!bot->running) {
            snprintf(r.badge, sizeof r.badge, "今日 %d 项", bot->today_tasks);
        }
        rows[count++] = r;
    }
    for (int i = 0; i < s->overlay_count; i++) {
        row_t r = overlay(&s->overlay_items[i]);
        if ((r.kind == 1 && s->team_highlight_count) || (r.kind == 2 && s->active_bot_count)) {
            bool duplicate = false;
            for (int j = 0; j < count; j++) {
                if (rows[j].kind == r.kind && !strcmp(rows[j].name, r.name)) {
                    duplicate = true;
                }
            }
            if (duplicate || r.priority > 0) {
                continue;
            }
        }
        rows[count++] = r;
    }

    int shown = 0;
    for (int rank = 0; rank <= 5; rank++) {
        for (int i = 0; i < count; i++) {
            row_t *r = &rows[i];
            if (r->priority != rank || (v->filter && v->filter != (r->kind ? r->kind : 3))) {
                continue;
            }
            draw_row(p, v, (v->filter == 3 ? 208 : 176) + shown * 98, r, false);
            if (++shown == (v->filter == 3 ? 3 : 4)) {
                return;
            }
        }
    }
    if (!shown) {
        px_label(p, 20, 310, 680, 40, TITLE, PX_TEXT_1, true, "%s",
                 v->filter ? "暂无相关动态" : "全部智能体待命中");
        px_label(p, 20, 366, 680, 26, TEXT, PX_TEXT_2, true, "%d 个协作群 · %d 位智能体 · 今日任务 %d 项",
                 s->groups_total, s->bots_total, s->bots_today_tasks);
    }
}

static void usage(lv_obj_t *p, const board_ui_snapshot_t *s)
{
    const char *keys[] = {"近 1 小时", "今日总计", "小时峰值", "近 7 天"};
    int values[] = {s->last_hour_tokens, s->today_tokens, s->peak_hourly_tokens, s->seven_day_tokens};
    char a[40], b[40];
    cost(b, s);
    for (int i = 0; i < 4; i++) {
        compact(a, values[i]);
        metric(p, 20 + i * 174, 14, 158, 108, keys[i], a, i == 1 ? b : "Token",
               i == 2 ? PX_BRAND : PX_CYAN);
    }
    lv_obj_t *o = px_card(p, 20, 136, 680, 290, PX_CARD, PX_BORDER);
    int peak = 0;
    for (int i = 0; i < 12; i++) {
        if (s->hourly_tokens[i] > peak) {
            peak = s->hourly_tokens[i];
        }
    }
    compact(a, peak);
    px_label(o, 24, 18, 620, 27, TEXT, PX_TEXT_1, false, "近 12 小时   %s %s",
             peak ? "峰值" : "暂无用量记录", peak ? a : "");
    px_box(o, 28, 58, 617, 1, PX_BORDER, 0);
    px_vu(o, s->hourly_tokens);
    for (int i = 0; i < 12; i++) {
        if (i % 3 == 0 || i == 11) {
            snprintf(a, sizeof a, "-%dh", 11 - i);
            px_label(o, 16 + i * 53, 246, 58, 24, MONO, PX_TEXT_3, true, "%s", i == 11 ? "NOW" : a);
        }
    }
    o = px_card(p, 20, 440, 680, 114, PX_CARD, PX_BORDER);
    compact(a, s->current_session_tokens);
    compact(b, s->last_turn_tokens);
    if (s->running) {
        px_label(o, 12, 42, 656, 30, TEXT, PX_TEXT_1, true, "会话累计 Token  %s      末轮 Token  %s", a, b);
    } else {
        px_label(o, 12, 42, 656, 30, TEXT, PX_TEXT_2, true, "当前无进行中会话");
    }
}

/* 设置页：三卡垂直节奏（104 + 216 + 200），融合全局静音与一键待机 */
static void settings(lv_obj_t *p, px_view_t *v)
{
    const board_ui_snapshot_t *s = v->data;
    const board_settings_t *cfg = board_settings_get();

    /* 卡 1 (h=104)：声音与待机快捷双键 */
    lv_obj_t *c1 = px_card(p, 20, 12, 680, 104, PX_CARD, PX_BORDER);
    int mute_bg = cfg->muted ? PX_AMBER_BG : PX_ELEV;
    int mute_edge = cfg->muted ? PX_AMBER : PX_BORDER_HI;
    int mute_fg = cfg->muted ? PX_AMBER : PX_TEXT_1;
    lv_obj_t *mute_btn = px_box(c1, 20, 20, 310, 64, mute_bg, mute_edge);
    px_bevel(mute_btn, 310, 64);
    px_corners(mute_btn, 310, 64, 6, cfg->muted ? PX_AMBER : PX_CORNER);
    px_link(mute_btn, v, MUTE_TOGGLE);
    fx_icon_speaker(mute_btn, 22, 22, mute_fg, cfg->muted);
    px_label(mute_btn, 54, 19, 240, 26, TEXT, mute_fg, false, "%s",
             cfg->muted ? "提示音  已静音" : "提示音  开");

    lv_obj_t *standby_btn = px_box(c1, 350, 20, 310, 64, PX_CYAN_BG, PX_CYAN);
    px_bevel(standby_btn, 310, 64);
    px_corners(standby_btn, 310, 64, 6, PX_CYAN);
    px_link(standby_btn, v, STANDBY);
    fx_icon_standby(standby_btn, 22, 22, PX_CYAN);
    px_label(standby_btn, 54, 19, 240, 26, TEXT, PX_CYAN, false, "立即待机");

    /* 卡 2 (h=216)：自动息屏 + 屏幕亮度 */
    lv_obj_t *c2 = px_card(p, 20, 128, 680, 216, PX_CARD, PX_BORDER);
    px_label(c2, 22, 16, 630, 24, TEXT, PX_TEXT_2, false, "自动息屏");
    const int sec[] = {0, 60, 300, 600, 1800};
    const char *names[] = {"常亮", "1 分", "5 分", "10 分", "30 分"};
    for (int i = 0; i < 5; i++) {
        bool sel = (cfg->screen_off_sec == sec[i]);
        lv_obj_t *b = px_box(c2, 20 + i * 130, 48, 120, 44,
                             sel ? PX_GREEN_BG : PX_ELEV, sel ? PX_GREEN : PX_BORDER_HI);
        if (sel) {
            px_corners(b, 120, 44, 5, PX_GREEN);
        }
        px_link(b, v, SLEEP + sec[i]);
        px_label(b, 4, 10, 112, 24, TEXT, sel ? PX_GREEN : PX_TEXT_1, true, "%s", names[i]);
    }
    px_label(c2, 22, 114, 630, 24, TEXT, PX_TEXT_2, false, "屏幕亮度");
    for (int i = 0; i < 4; i++) {
        int pct = 40 + i * 20;
        bool sel = (cfg->brightness == pct);
        lv_obj_t *b = px_box(c2, 20 + i * 163, 146, 151, 44,
                             sel ? PX_GREEN_BG : PX_ELEV, sel ? PX_GREEN : PX_BORDER_HI);
        if (sel) {
            px_corners(b, 151, 44, 5, PX_GREEN);
        }
        px_link(b, v, BRIGHT + pct);
        px_label(b, 4, 10, 143, 24, TEXT, sel ? PX_GREEN : PX_TEXT_1, true, "%d%%", pct);
    }

    /* 卡 3 (h=200)：网关与网络信息 + 双操作键 */
    lv_obj_t *c3 = px_card(p, 20, 356, 680, 200, PX_CARD, PX_BORDER);
    px_label(c3, 22, 14, 636, 30, TEXT, PX_TEXT_1, false, "%s  %s", s->gateway_name, s->gateway_version);
    px_label(c3, 22, 48, 636, 24, TEXT, PX_TEXT_2, false, "网关   %s", s->gateway_url);
    px_label(c3, 22, 76, 636, 24, TEXT, PX_TEXT_2, false, "WiFi   %s   ·   %s", s->wifi_ssid, s->ip);
    px_button(c3, v, WIFI, 20, 126, 310, 52, PX_ELEV, "切换 WiFi");
    px_button(c3, v, GATEWAY, 350, 126, 310, 52, PX_ELEV, "更换网关");
}

void px_pages(lv_obj_t *root, px_view_t *v)
{
    const board_ui_snapshot_t *s = v->data;
    const board_settings_t *cfg = board_settings_get();
    bool idle = v->page == HOME && s->gateway_online &&
                (s->state == BOARD_UI_STATE_IDLE || s->state == BOARD_UI_STATE_DONE);
    int color = !s->gateway_online || s->state == BOARD_UI_STATE_ERROR ? PX_RED
                : pending(s)                                           ? PX_AMBER
                                                                       : PX_GREEN;
    bool top_pulse = !s->gateway_online || pending(s) > 0 || s->state == BOARD_UI_STATE_RUNNING;

    /* 顶栏 720x56：直角精密分割线 + 左右状态端头刻线 + 右侧满高 64x56 一键静音热区 */
    lv_obj_t *bar = px_box(root, 0, 0, 720, 56, PX_BG, 0);
    px_box(bar, 0, 55, 720, 1, PX_DIVIDER, 0);
    px_box(bar, 20, 54, 44, 2, color, 0);
    px_box(bar, 656, 54, 44, 2, PX_CORNER, 0);
    px_mark(bar, 20, 16, 3);
    px_label(bar, 54, 16, 246, 26, TEXT, PX_TEXT_1, false, "%s", s->gateway_name);
    lv_obj_t *led = fx_beacon(bar, 306, 19, color, top_pulse);
    if (top_pulse) {
        px_track_beacon(v, led);
    }
    px_label(bar, 330, 16, 130, 26, MONO, color, false, "%s",
             s->gateway_online ? "ONLINE"
             : s->auth_expired ? "401"
                               : "OFFLINE");
    if (!idle) {
        px_label(bar, 488, 16, 98, 26, MONO, PX_TEXT_1, true, "%s",
                 s->clock_time[0] ? s->clock_time : "--:--");
    }
    for (int i = 0; i < 4; i++) {
        px_box_r(bar, 602 + i * 9, 32 - i * 4, 5, 4 + i * 4,
                 s->wifi_ssid[0] ? PX_GREEN : PX_BORDER, 0, 2);
    }

    /* 顶栏一键静音：64x56 满高点击热区 + 48x40 圆角视觉键 */
    lv_obj_t *mute_hit = px_box(bar, 656, 0, 64, 56, PX_BG, 0);
    lv_obj_set_style_bg_opa(mute_hit, LV_OPA_TRANSP, 0);
    px_link(mute_hit, v, MUTE_TOGGLE);
    lv_obj_t *mute_vis = px_box(mute_hit, 4, 8, 48, 40,
                                cfg->muted ? PX_AMBER_BG : PX_CARD,
                                cfg->muted ? PX_AMBER : PX_BORDER);
    px_corners(mute_vis, 48, 40, 5, cfg->muted ? PX_AMBER : PX_CORNER);
    fx_icon_speaker(mute_vis, 13, 10, cfg->muted ? PX_AMBER : PX_TEXT_2, cfg->muted);

    /* 主内容区 720x580 */
    lv_obj_t *p = px_box(root, 0, 56, 720, 580, PX_BG, 0);
    switch (v->page) {
    case HOME:
        overview(p, v, idle);
        break;
    case AGENTS:
        agents(p, v);
        break;
    case USAGE:
        usage(p, s);
        break;
    case SETTINGS:
        settings(p, v);
        break;
    }

    /* 底栏硬朗直角精密仪表栏（680x62，0 圆角 + 削切高光 + 四角角标 + 选中底发光条） */
    lv_obj_t *dock = px_box(root, 20, 646, 680, 62, PX_CARD, PX_BORDER_HI);
    px_bevel(dock, 680, 62);
    px_corners(dock, 680, 62, 10, PX_CORNER);
    const char *tabs[] = {"总览", "智能体", "用量", "设置"};
    for (int i = 0; i < 4; i++) {
        bool active = (v->page == i);
        lv_obj_t *btn = px_box(dock, 10 + i * 166, 6, 162, 50,
                               active ? PX_ACTIVE : PX_CARD, active ? PX_BORDER_HI : 0);
        if (!active) {
            lv_obj_set_style_bg_opa(btn, LV_OPA_TRANSP, 0);
        } else {
            px_bevel(btn, 162, 50);
            px_corners(btn, 162, 50, 6, PX_BRAND);
        }
        px_link(btn, v, i);
        int fg = active ? PX_TEXT_1 : PX_TEXT_2;
        fx_icon_dock(btn, 36, 16, i, fg);
        px_label(btn, 62, 13, 76, 24, TEXT, fg, false, "%s", tabs[i]);
        if (active) {
            px_box(btn, 41, 47, 80, 3, PX_BRAND, 0);
        }
        if (i == AGENTS && pending(s)) {
            px_box(btn, 140, 8, 8, 8, PX_AMBER, 0);
        }
        if (i == SETTINGS && (!s->gateway_online || s->state == BOARD_UI_STATE_ERROR)) {
            px_box(btn, 140, 8, 8, 8, PX_RED, 0);
        }
    }
}
