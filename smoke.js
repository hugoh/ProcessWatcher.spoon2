// Run in the Hammerspoon 2 console:
//   require("~/Code/hugoh/ProcessWatcher.spoon2/smoke.js")
// Safe: it only reads processes and never terminates any.
const pw = hs.spoons.load("ProcessWatcher", { path: __dirname });
pw.start();
hs.timer.doAfter(3, () => {
  console.log(pw.configSummary());
  console.log(pw.status());
});
hs.notify
  .create({
    title: "ProcessWatcher smoke test",
    body: "Click me, or a button",
    actions: [
      { identifier: "IGNORE", title: "Ignore" },
      { identifier: "TERMINATE", title: "Terminate", destructive: true },
    ],
    callback: (response) =>
      console.log(`notification action: ${response.actionIdentifier}`),
  })
  ?.send();
hs.ui
  .dialog("ProcessWatcher smoke test")
  .informativeText("Press Terminate: nothing is terminated.")
  .buttons(["Cancel", "Ignore", "Terminate"])
  .onButton((index) => console.log(`dialog button: ${index} (expect 2)`))
  .show();
console.log(
  "Check: a thermometer in the menu bar with Top CPU/Memory in its menu; " +
    "a summary and status below in 3s, with no 'unparsable ps line' warnings; " +
    "the notification (body and both buttons) and dialog log what you click. pw.stop() removes the item.",
);
