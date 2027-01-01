/* The markup an AI would send, used by the components e2e and by the screenshots: every component once (the catalogue) and one
   long strip for a wall screen. Lists are JSON, as page_describe says. */
const j = (v) => JSON.stringify(v).replace(/'/g, '&#39;');

export const CATALOGUE = `<div style="padding:.6rem">
<div data-c="group" data-cols="3">
<div data-c="stat" data-label="Battery" data-value="81" data-unit="%" data-trend="down" data-delta="-3" data-warn="30" data-alert="15"></div>
<div data-c="stat" data-label="Power" data-value="12480" data-unit="W" data-trend="up" data-delta="+2k" data-size="l"></div>
<div data-c="time" data-mode="clock" data-label="Now"></div>
<div data-c="time" data-mode="countdown" data-seconds="754" data-label="Roast ready in"></div>
<div data-c="time" data-mode="date" data-at="2027-03-14T09:30" data-format="datetime" data-label="Next visit"></div>
<div data-c="gauge" data-label="Battery" data-value="81" data-unit="%" data-warn="30" data-alert="15"></div>
<div data-c="gauge" data-shape="ring" data-label="Load" data-value="47" data-unit="%"></div>
<div data-c="gauge" data-shape="dial" data-label="Pressure" data-value="3.2" data-min="0" data-max="6" data-unit="bar" data-alert="5"></div>
<div data-c="meter" data-label="Tank" data-value="64" data-unit="%" data-warn="80" data-alert="95"></div>
<div data-c="meter" data-label="CPU" data-value="82" data-unit="%" data-segments="20" data-warn="70" data-alert="90"></div>
<div data-c="spark" data-label="Temperature" data-values='${j([18, 18.5, 19, 18.8, 20, 21.5, 21, 22.4, 23, 22.1])}'></div>
</div>
<div data-c="chart" data-label="CPU and memory" data-unit="%" data-min="0" data-max="100" data-fill="1" data-names='["CPU","Memory"]' data-values='${j([[20, 35, 30, 50, 45, 60, 40, null, 70, 65], [40, 42, 41, 45, 47, 46, 50, 52, 51, 55]])}'></div>
<div data-c="group" data-cols="2">
<div data-c="bars" data-label="Visitors per day" data-values='${j([12, 30, 22, 41, 38, 15, 9])}' data-labels='${j(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])}'></div>
<div data-c="rows" data-rows='${j([['Pump 1', 'ON', 'ok'], ['Pump 2', 'Slow', 'warn'], ['Heater', 'Fault', 'alert'], ['Vent', 'Off', 'off']])}'></div>
</div>
<div data-c="group" data-cols="4"><span data-c="led" data-state="ok" data-label="Network"></span><span data-c="led" data-state="warn" data-label="Battery low"></span><span data-c="led" data-state="alert" data-blink="1" data-label="Door open"></span><span data-c="led" data-state="off" data-label="Spare"></span></div>
<div data-c="banner" data-level="info">Backup finished</div>
<div data-c="banner" data-level="attention">Pump 2 is slow</div>
<div data-c="banner" data-level="urgent">Door open for 5 minutes</div>
<div data-c="group" data-cols="3"><button data-c="button" data-press="start" data-text="Start the pump">Start</button><button data-c="button" data-kind="quiet" data-press="later" data-text="Later">Later</button><button data-c="button" data-kind="danger" data-press="stop" data-text="Stop the pump">Stop</button></div>
<div data-c="tabs"><section data-tab="Today"><div data-c="stat" data-label="Visitors" data-value="214"></div></section><section data-tab="Week"><div data-c="stat" data-label="Visitors" data-value="1380"></div></section></div>
<div data-c="text" data-role="note">Updated 12:30</div>
</div>`;

/* Wrong data, every kind: a dash, a grey state, the true number with an arrow, never a fake zero. */
export const WRONG = `<div style="padding:.6rem"><div data-c="group" data-cols="4">
<div data-c="stat" data-label="Missing" data-unit="W"></div>
<div data-c="gauge" data-label="Not a number" data-value="abc"></div>
<div data-c="gauge" data-label="Over the max" data-value="140" data-unit="%" data-alert="120"></div>
<div data-c="meter" data-label="Min over max" data-value="5" data-min="10" data-max="2"></div>
<div data-c="spark" data-label="One point" data-values="[4]"></div>
<div data-c="chart" data-label="Empty" data-values="[]"></div>
<div data-c="bars" data-label="Gap" data-values='[3,null,5]'></div>
<div data-c="rows" data-rows='[["Only a label"],["Odd state","x","nope"]]'></div>
</div></div>`;

/* A wall of 2560 x 720, size l: two rows of information that use its height. */
export const WALL = `<div style="padding:.6rem">
<div data-c="group" data-cols="4">
<div data-c="time" data-mode="clock" data-size="l" data-label="Now"></div>
<div data-c="gauge" data-size="l" data-label="Battery" data-value="81" data-unit="%" data-warn="30" data-alert="15"></div>
<div data-c="stat" data-size="l" data-label="Power" data-value="12480" data-unit="W" data-trend="up" data-delta="+2k"></div>
<div data-c="chart" data-size="l" data-label="CPU and memory" data-unit="%" data-min="0" data-max="100" data-names='["CPU","Memory"]' data-fill="1" data-values='${j([[20, 35, 30, 50, 45, 60, 40, 55, 70, 65, 50, 58], [40, 42, 41, 45, 47, 46, 50, 52, 51, 55, 54, 57]])}'></div>
</div>
<div data-c="group" data-cols="4">
<div data-c="rows" data-size="l" data-rows='${j([['Pump 1', 'ON', 'ok'], ['Pump 2', 'Slow', 'warn'], ['Heater', 'Fault', 'alert']])}'></div>
<div data-c="bars" data-size="l" data-label="Visitors" data-values='${j([12, 30, 22, 41, 38, 15, 9])}' data-labels='${j(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])}'></div>
<div data-c="group" data-dir="col"><div data-c="meter" data-size="l" data-label="Tank" data-value="64" data-unit="%" data-segments="16" data-warn="80"></div>
<div data-c="banner" data-level="attention" data-size="l">Pump 2 is slow</div></div>
<div data-c="group" data-dir="col"><div data-c="text" data-role="subtitle">Controls</div><div data-c="group" data-cols="2"><button data-c="button" data-size="l" data-press="a">Start</button><button data-c="button" data-size="l" data-kind="danger" data-press="b">Stop</button></div></div>
</div>
</div>`;
