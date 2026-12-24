/*
 * SOULPRINT voice studio helpers: 28 guided prompts, WAV encoding at 24 kHz mono PCM16,
 * loudness stats, and browser-side decoding/resampling for recordings and uploads.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.SoulprintVoice = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const TARGET_SAMPLE_RATE = 24000;
  const MAX_RECORD_SECONDS = 90;
  const MAX_UPLOAD_SECONDS = 300;

  const PROMPTS = [
    { id: "v01", category: "基础朗读", mode: "read", title: "清晨的街道", text: "清晨的街道还很安静。早餐店刚掀开蒸笼，白气慢慢升起来，路边有一只橘猫蹲在台阶上，看着来来往往的人。新的一天，就这样不紧不慢地开始了。" },
    { id: "v02", category: "基础朗读", mode: "read", title: "雨后的空气", text: "我喜欢下雨以后的空气。窗户上还挂着水珠，风从阳台吹进来，带着一点潮湿的草木味。这个时候最适合泡一杯热茶，把没看完的书翻到上次折角的那一页。" },
    { id: "v03", category: "叙事", mode: "read", title: "小时候的夏天", text: "小时候的夏天好像特别长。放学以后，我们总爱跑到巷口的小卖部，用攒了好几天的零花钱买一根冰棍。天快黑了才想起回家，远远就能听见家里人在喊我的名字。" },
    { id: "v04", category: "叙事", mode: "read", title: "一次小小的冒险", text: "那天我们决定走一条没走过的路。地图上看起来很近，真正走起来才发现要穿过一片小树林。天色慢慢暗下来，谁也没说要回头，最后居然真的找到了出口。" },
    { id: "v05", category: "疑问", mode: "read", title: "好奇宝宝", text: "你说，为什么人在认真想事情的时候，会不自觉地抬头看天花板？还有，为什么明明很困了，却还是舍不得放下手机？你有没有过这种感觉，好像越是想早点睡，脑子反而越清醒？" },
    { id: "v06", category: "情绪", mode: "read", title: "真的很开心", text: "今天真的太开心了！我本来只是随便试试，没想到居然一次就成功。刚才看到结果的时候，我差点从椅子上跳起来。不行，我一定要把这个好消息告诉所有人，今天谁也别想拦着我高兴！" },
    { id: "v07", category: "情绪", mode: "read", title: "有点低落", text: "其实我今天有点难过，也不知道该跟谁说。事情并不大，可就是一直堵在心里。算了，不说这些了，让我一个人安静一会儿吧，明天应该就会好起来的。" },
    { id: "v08", category: "情绪", mode: "read", title: "温柔安慰", text: "别着急，慢慢来。谁都会有状态不好的时候，你已经做得很好了。要是觉得累，就先歇一会儿，喝点热水。我哪儿也不去，就在这儿陪着你，等你想说的时候再说。" },
    { id: "v09", category: "情绪", mode: "read", title: "无奈吐槽", text: "我真的服了，怎么会有这种事。明明说好了今天弄完，结果临时又变卦。我站在那儿半天，都不知道该摆什么表情。算了算了，生气也没用，反正最后干活的还是我。" },
    { id: "v10", category: "情绪", mode: "read", title: "惊讶", text: "等一下，你再说一遍？真的假的，这也太巧了吧！我刚刚还在想这件事，结果转头就发生了。不是，这世界也太小了，怎么到哪儿都能碰上，我到现在都没反应过来。" },
    { id: "v11", category: "节奏", mode: "read", title: "快一点", text: "快起快起，来不及了！东西都拿好了吗？手机、钥匙、充电宝，还有桌上的文件，别落下。电梯来了，快快快，先别管头发了，再不走就真的迟到了，我们路上再说！" },
    { id: "v12", category: "节奏", mode: "read", title: "慢一点", text: "夜已经很深了。远处的灯一盏一盏地暗下去，屋子里只剩下钟表轻轻走动的声音。风从窗缝里溜进来，把窗帘吹起一个很小的弧度。晚安，今天也辛苦你了。" },
    { id: "v13", category: "对话", mode: "read", title: "老朋友见面", text: "嗨，好久不见！最近怎么样？我前几天还想起你呢，没想到今天就碰上了。你最近是不是挺忙的，看你好像瘦了一点。改天有空一起吃饭吧，我请客，地方你来挑。" },
    { id: "v14", category: "对话", mode: "read", title: "委婉拒绝", text: "这件事我可能没办法帮你，实在抱歉。我最近自己的安排已经排得很满，再接下来的话，两边都容易耽误。真的谢谢你想到我，但我这次就不勉强答应了，希望你能理解。" },
    { id: "v15", category: "读音", mode: "read", title: "数字与名字", text: "明天的会议安排在下午三点半，地点是二号楼五层，联系人叫林知夏。资料一共需要打印十二份，另外准备三个备用文件夹，预算大概四千八百元，麻烦你核对一下有没有出入。" },
    { id: "v16", category: "读音", mode: "read", title: "绕口令", text: "四是四，十是十，十四是十四，四十是四十。红鲤鱼与绿鲤鱼与驴。吃葡萄不吐葡萄皮，不吃葡萄倒吐葡萄皮。黑化肥发灰会挥发，灰化肥挥发会发黑。" },
    { id: "v17", category: "对话", mode: "read", title: "电话留言", text: "你好，我现在不方便接电话，听到了请在滴声后留言。如果是工作上的事，可以直接发消息给我，我忙完会尽快回复。着急的话，也可以联系我的同事小周。谢谢，祝你今天顺利。" },
    { id: "v18", category: "说明", mode: "read", title: "解释一个小功能", text: "这个功能用起来其实很简单：先点开右上角的设置，找到声音选项，然后选择你要使用的那一个。确认以后按保存，回到主页就能看到变化了。如果中途卡住，可以刷新页面再试一次。" },
    { id: "v19", category: "睡前故事", mode: "read", title: "一只小鲸鱼", text: "从前有一只很小的鲸鱼，它总觉得自己不够勇敢。有一天，它跟着月光游到了很远的地方，遇见了好多会发光的鱼。它们告诉它，害怕的时候只要继续往前游一小步，就已经很了不起了。" },
    { id: "v20", category: "播报", mode: "read", title: "好消息播报", text: "各位各位，注意了！现在插播一条好消息：我们期待了很久的活动，终于要在本周六开始了！这次准备了很多好玩的东西，还有神秘礼物等着大家。别犹豫了，叫上你的朋友，我们现场见！" },
    { id: "v21", category: "自由说", mode: "talk", title: "最近开心的小事", text: "聊聊最近让你觉得开心的一件小事，可以是一顿好吃的、抢到的东西，或者别人随口说的一句话。" },
    { id: "v22", category: "自由说", mode: "talk", title: "最近的无语瞬间", text: "讲讲最近让你有点无语或者哭笑不得的事：发生了什么，你当时是什么反应，后来怎么处理的？" },
    { id: "v23", category: "自由说", mode: "talk", title: "最爱的食物", text: "描述一种你最喜欢的食物：它是什么味道的，什么时候最想吃，会让你想到什么人或者什么场景？" },
    { id: "v24", category: "自由说", mode: "talk", title: "一个爱好", text: "说说你的一个爱好：平时怎么玩，为什么喜欢它，最让你上瘾的地方是什么？" },
    { id: "v25", category: "自由说", mode: "talk", title: "身边的一个人", text: "介绍一位对你很重要或者很有趣的人，不用提真实姓名。说说他或她是什么样的人，你们平时怎么相处。" },
    { id: "v26", category: "自由说", mode: "talk", title: "理想的一天", text: "如果明天完全属于你，不用考虑工作和别人的安排，你会怎么过这一天？从醒来开始说。" },
    { id: "v27", category: "自由说", mode: "talk", title: "给未来的自己", text: "对一年以后的自己说几句话：你想提醒他或她什么，又希望那时候的自己过着怎样的生活？" },
    { id: "v28", category: "自由说", mode: "talk", title: "此刻随便说说", text: "随便聊聊你此刻的状态：今天过得怎么样，现在在哪里，脑子里正在想什么，想到哪儿说到哪儿。" },
  ];

  function round2(n) { return Math.round(n * 100) / 100; }
  function dbFS(value) { return value <= 0 ? -120 : Math.round(20 * Math.log10(value) * 10) / 10; }

  function analyzeSamples(samples) {
    let peak = 0;
    let sumSq = 0;
    for (let i = 0; i < samples.length; i++) {
      const v = samples[i];
      const a = v < 0 ? -v : v;
      if (a > peak) peak = a;
      sumSq += v * v;
    }
    const rms = samples.length ? Math.sqrt(sumSq / samples.length) : 0;
    return { peakDb: dbFS(peak), rmsDb: dbFS(rms) };
  }

  function writeAscii(view, offset, text) {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  }

  function encodeWav(samples, sampleRate) {
    const rate = Number(sampleRate) || TARGET_SAMPLE_RATE;
    const n = samples.length;
    const buffer = new ArrayBuffer(44 + n * 2);
    const view = new DataView(buffer);
    writeAscii(view, 0, "RIFF");
    view.setUint32(4, 36 + n * 2, true);
    writeAscii(view, 8, "WAVE");
    writeAscii(view, 12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, rate, true);
    view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeAscii(view, 36, "data");
    view.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(44 + i * 2, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7FFF), true);
    }
    return new Uint8Array(buffer);
  }

  function extFromMime(mime, originalName) {
    const m = String(mime || "").toLowerCase();
    if (m.includes("wav")) return "wav";
    if (m.includes("webm")) return "webm";
    if (m.includes("ogg") || m.includes("opus")) return "ogg";
    if (m.includes("mpeg") || m.includes("mp3")) return "mp3";
    if (m.includes("mp4") || m.includes("m4a") || m.includes("aac")) return "m4a";
    if (m.includes("flac")) return "flac";
    const name = String(originalName || "");
    const dot = name.lastIndexOf(".");
    return dot >= 0 ? name.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "") || "bin" : "bin";
  }

  async function convertBlobToWav(blob, targetRate) {
    const rate = Number(targetRate) || TARGET_SAMPLE_RATE;
    const AC = typeof window !== "undefined" ? (window.AudioContext || window.webkitAudioContext) : null;
    const OAC = typeof window !== "undefined" ? (window.OfflineAudioContext || window.webkitOfflineAudioContext) : null;
    if (!AC || !OAC) throw new Error("当前浏览器不支持音频解码");
    const arrayBuffer = await blob.arrayBuffer();
    const ctx = new AC();
    let decoded;
    try {
      decoded = await new Promise(function (resolve, reject) {
        let settled = false;
        const done = function (v) { if (!settled) { settled = true; resolve(v); } };
        const fail = function (e) { if (!settled) { settled = true; reject(e); } };
        try {
          const p = ctx.decodeAudioData(arrayBuffer.slice(0), done, fail);
          if (p && typeof p.then === "function") p.then(done, fail);
        } catch (e) { fail(e); }
      });
    } finally {
      try { await ctx.close(); } catch (e) { /* ignore */ }
    }
    if (!decoded || !decoded.length || !decoded.duration) throw new Error("无法解码音频");
    const duration = decoded.duration;
    const frames = Math.max(1, Math.ceil(duration * rate));
    const offline = new OAC(1, frames, rate);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start(0);
    const rendered = await offline.startRendering();
    const samples = rendered.getChannelData(0);
    const stats = analyzeSamples(samples);
    return {
      bytes: encodeWav(samples, rate),
      sampleRate: rate,
      durationSec: round2(rendered.duration || duration),
      peakDb: stats.peakDb,
      rmsDb: stats.rmsDb,
    };
  }

  async function prepareSample(blob, options) {
    const opts = options || {};
    const rate = Number(opts.targetRate) || TARGET_SAMPLE_RATE;
    try {
      const wav = await convertBlobToWav(blob, rate);
      return {
        blob: new Blob([wav.bytes], { type: "audio/wav" }),
        mime: "audio/wav",
        ext: "wav",
        durationSec: wav.durationSec,
        peakDb: wav.peakDb,
        rmsDb: wav.rmsDb,
        converted: true,
      };
    } catch (err) {
      return {
        blob: blob,
        mime: blob.type || "application/octet-stream",
        ext: extFromMime(blob.type, opts.originalName),
        durationSec: 0,
        peakDb: null,
        rmsDb: null,
        converted: false,
        warning: "浏览器无法解码这段音频，已保留原文件格式。",
      };
    }
  }

  return {
    PROMPTS: PROMPTS,
    TARGET_SAMPLE_RATE: TARGET_SAMPLE_RATE,
    MAX_RECORD_SECONDS: MAX_RECORD_SECONDS,
    MAX_UPLOAD_SECONDS: MAX_UPLOAD_SECONDS,
    encodeWav: encodeWav,
    analyzeSamples: analyzeSamples,
    extFromMime: extFromMime,
    convertBlobToWav: convertBlobToWav,
    prepareSample: prepareSample,
  };
});
