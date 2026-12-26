export function buildMacApplicationMenuTemplate({
  appName = "rCodex",
  onOpenPreferences = () => {},
  onQuit = () => {},
} = {}) {
  return [
    {
      label: appName,
      submenu: [
        {
          id: "preferences",
          label: "偏好设置…",
          accelerator: "Command+,",
          click: () => onOpenPreferences(),
        },
        { type: "separator" },
        {
          id: "quit",
          label: `退出 ${appName}`,
          accelerator: "Command+Q",
          click: () => onQuit(),
        },
      ],
    },
    {
      label: "编辑",
      submenu: [
        { role: "undo", label: "撤销" },
        { role: "redo", label: "重做" },
        { type: "separator" },
        { role: "cut", label: "剪切" },
        { role: "copy", label: "复制" },
        { role: "paste", label: "粘贴" },
        { role: "selectAll", label: "全选" },
      ],
    },
  ];
}

export function installMacApplicationMenu({
  Menu,
  platform = process.platform,
  appName = "rCodex",
  onOpenPreferences = () => {},
  onQuit = () => {},
} = {}) {
  if (!Menu) return null;
  if (platform !== "darwin") {
    Menu.setApplicationMenu(null);
    return null;
  }
  const template = buildMacApplicationMenuTemplate({
    appName,
    onOpenPreferences,
    onQuit,
  });
  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
  return menu;
}
