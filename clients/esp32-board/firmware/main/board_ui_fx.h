/**
 * rCodex ESP32 小看板动效与几何图标模块
 *
 * 64 点整数正弦 LUT（零每帧浮点 sinf、零堆分配），驱动 4 层 20fps 局部自绘动效与几何图标。
 */

#pragma once

#include "lvgl.h"
#include <stdbool.h>
#include <stdint.h>

#define FX_MAX_BEACONS  8
#define FX_MAX_ROW_DOTS 6

/* 0..63 相位查表，返回 0..255 正弦幅度 */
uint8_t fx_sin_lut(uint8_t phase);

/* 5 层进行中动效控件（均仅 1 个 LVGL 对象，LV_EVENT_DRAW_MAIN 局部绘制，全面硬朗直角） */
lv_obj_t *fx_edge_runner(lv_obj_t *parent, int x, int y, int w, int h, int color, bool reverse);
lv_obj_t *fx_scan_bar(lv_obj_t *parent, int x, int y, int w, int h, int color);
lv_obj_t *fx_eq_bars(lv_obj_t *parent, int x, int y, int w, int h, int color, int intensity);
lv_obj_t *fx_beacon(lv_obj_t *parent, int x, int y, int color, bool animate);
lv_obj_t *fx_row_dots(lv_obj_t *parent, int x, int y, int color);

/* 几何图标（零字库、零图片资源） */
lv_obj_t *fx_icon_speaker(lv_obj_t *parent, int x, int y, int color, bool muted);
lv_obj_t *fx_icon_standby(lv_obj_t *parent, int x, int y, int color);
lv_obj_t *fx_icon_dock(lv_obj_t *parent, int x, int y, int tab, int color);
