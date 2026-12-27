(() => {
  const {action, storage, runtime} = globalThis.browser || chrome;
  const key = 'xfmc_enabled';
  let queue = Promise.resolve();

  // Serialize quick clicks, and draw only the state successfully saved in storage.
  function sync(toggle = false) {
    queue = queue.then(async () => {
      const raw = (await storage.local.get(key))[key];
      let enabled = (raw?.xfmc_enabled ?? raw) !== false;
      if (toggle) {
        enabled = !enabled;
        await storage.local.set({[key]: enabled});
      }
      // Text badge: brand blue "开" when on, clean logo when off.
      if (enabled) {
        await action.setBadgeBackgroundColor({color: '#1765db'});
        await action.setBadgeText({text: '开'});
      } else {
        await action.setBadgeText({text: ''});
      }
      await action.setTitle({title: enabled ? 'X互关蓝助手 · 已开启，点击关闭' : 'X互关蓝助手 · 已关闭，点击开启'});
    }).catch(error => console.error('X互关蓝助手开关同步失败', error));
    return queue;
  }
  action.onClicked.addListener(() => sync(true));
  runtime.onInstalled.addListener(() => sync());
  runtime.onStartup.addListener(() => sync());
  storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[key]) sync();
  });
  sync();
})();
