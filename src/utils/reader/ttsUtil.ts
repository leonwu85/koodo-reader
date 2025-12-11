import { Howl } from "howler";
import PluginModel from "../../models/Plugin";
import { getAllVoices } from "../common";
import toast from "react-hot-toast";
import { ConfigService } from "../../assets/lib/kookit-extra-browser.min";

class TTSUtil {
  static player: any;
  static currentAudioPath: string = "";
  static audioPaths: string[] = [];
  static isPaused: boolean = false;
  static async readAloud(currentIndex: number) {
    return new Promise<string>(async (resolve) => {
      let audioPath = this.audioPaths[currentIndex];
      if (!audioPath) {
        resolve("loaderror");
        return;
      }
      // Ensure file:// protocol for local paths in Electron
      let audioSrc = audioPath;
      if (audioPath && !audioPath.startsWith("http") && !audioPath.startsWith("file://")) {
        audioSrc = "file://" + audioPath;
      }
      console.info("TTSUtil.readAloud playing:", audioSrc);
      var sound = new Howl({
        src: [audioSrc],
        onloaderror: (id, err) => {
          console.error("TTSUtil.readAloud load error:", err, "path:", audioSrc);
          resolve("loaderror");
        },
        onload: async () => {
          this.player.play();
          resolve("load");
        },
      });
      this.player = sound;
    });
  }
  static async cacheAudio(
    nodeList: string[],
    voiceIndex: number,
    speed: number,
    plugins: PluginModel[]
  ) {
    this.isPaused = false;
    let voiceList = getAllVoices(plugins);
    if (voiceIndex >= voiceList.length) {
      voiceIndex = 0;
    }
    let voice = voiceList[voiceIndex];
    if (!voice || !voice.plugin) {
      return;
    }
    let plugin = plugins.find((item) => item.key === voice.plugin);
    if (!plugin) {
      return;
    }
    for (let index = 0; index < nodeList.length; index++) {
      if (this.isPaused) {
        break;
      }
      const nodeText = nodeList[index];
      try {
        let processedText = nodeText
          .replace(/\s\s/g, "")
          .replace(/\r/g, "")
          .replace(/\n/g, "")
          .replace(/\t/g, "")
          .replace(/&/g, "")
          .replace(/\f/g, "");
        
        // Filter special symbols and emojis if setting is enabled (default: enabled)
        const filterSetting = ConfigService.getReaderConfig("isFilterTTSSymbols");
        if (filterSetting !== "no") {
          processedText = this.filterSpecialSymbols(processedText);
        }
        
        let audioPath = await window
          .require("electron")
          .ipcRenderer.invoke("generate-tts", {
            text: processedText,
            speed,
            plugin: plugin,
            config: voice.config,
          });
        if (audioPath) {
          this.audioPaths.push(audioPath);
        }
      } catch (err) {
        console.error("generate-tts error:", err);
        const errMsg = (err && err.message) || String(err);
        try {
          // include plugin/region/voice context if available
          const pluginKey = plugin && plugin.key ? plugin.key : "unknown";
          const region = (voice && voice.config && (voice.config.region || voice.config.region === "") && voice.config.region) || (voice && voice.config && voice.config.region) || "";
          const voiceName = (voice && (voice.name || voice.displayName || voice.display)) || "";
          toast.error("TTS failed: " + errMsg + (pluginKey ? ` (plugin=${pluginKey}` : "") + (region ? ` region=${region}` : "") + (voiceName ? ` voice=${voiceName})` : ")"));
        } catch (e) {
          console.error("toast error", e);
        }
        // Stop further generation and mark paused
        this.isPaused = true;
        break;
      }
    }
  }
  static async pauseAudio() {
    if (this.player && this.player.stop) {
      this.player.stop();
      this.isPaused = true;
      setTimeout(() => {
        window.require("electron").ipcRenderer.invoke("clear-tts");
        this.audioPaths = [];
      }, 1000);
    }
  }
  static getAudioPaths() {
    return this.audioPaths;
  }
  static setAudioPaths() {
    this.audioPaths = [];
  }
  static getPlayer() {
    return this.player;
  }
  static getVoiceList(plugins: PluginModel[]) {
    let voices = getAllVoices(plugins);
    return [...voices, { name: "Add new voice", url: "", type: "" }];
  }
  /**
   * Filter special symbols and emojis from text, preserving punctuation marks
   */
  static filterSpecialSymbols(text: string): string {
    if (!text) return text;
    
    // Remove emojis (various Unicode ranges for emojis)
    let filtered = text
      // Emoticons, Dingbats, Symbols
      .replace(/[\u{1F600}-\u{1F64F}]/gu, "") // Emoticons
      .replace(/[\u{1F300}-\u{1F5FF}]/gu, "") // Misc Symbols and Pictographs
      .replace(/[\u{1F680}-\u{1F6FF}]/gu, "") // Transport and Map
      .replace(/[\u{1F1E0}-\u{1F1FF}]/gu, "") // Flags
      .replace(/[\u{2600}-\u{26FF}]/gu, "")   // Misc symbols
      .replace(/[\u{2700}-\u{27BF}]/gu, "")   // Dingbats
      .replace(/[\u{1F900}-\u{1F9FF}]/gu, "") // Supplemental Symbols and Pictographs
      .replace(/[\u{1FA00}-\u{1FA6F}]/gu, "") // Chess Symbols
      .replace(/[\u{1FA70}-\u{1FAFF}]/gu, "") // Symbols and Pictographs Extended-A
      .replace(/[\u{231A}-\u{231B}]/gu, "")   // Watch, Hourglass
      .replace(/[\u{23E9}-\u{23F3}]/gu, "")   // Various symbols
      .replace(/[\u{23F8}-\u{23FA}]/gu, "")   // Various symbols
      .replace(/[\u{25AA}-\u{25AB}]/gu, "")   // Squares
      .replace(/[\u{25B6}]/gu, "")            // Play button
      .replace(/[\u{25C0}]/gu, "")            // Reverse button
      .replace(/[\u{25FB}-\u{25FE}]/gu, "")   // Squares
      .replace(/[\u{2614}-\u{2615}]/gu, "")   // Umbrella, Hot beverage
      .replace(/[\u{2648}-\u{2653}]/gu, "")   // Zodiac
      .replace(/[\u{267F}]/gu, "")            // Wheelchair
      .replace(/[\u{2693}]/gu, "")            // Anchor
      .replace(/[\u{26A1}]/gu, "")            // High voltage
      .replace(/[\u{26AA}-\u{26AB}]/gu, "")   // Circles
      .replace(/[\u{26BD}-\u{26BE}]/gu, "")   // Soccer, Baseball
      .replace(/[\u{26C4}-\u{26C5}]/gu, "")   // Snowman, Sun
      .replace(/[\u{26CE}]/gu, "")            // Ophiuchus
      .replace(/[\u{26D4}]/gu, "")            // No entry
      .replace(/[\u{26EA}]/gu, "")            // Church
      .replace(/[\u{26F2}-\u{26F3}]/gu, "")   // Fountain, Golf
      .replace(/[\u{26F5}]/gu, "")            // Sailboat
      .replace(/[\u{26FA}]/gu, "")            // Tent
      .replace(/[\u{26FD}]/gu, "")            // Fuel pump
      .replace(/[\u{2702}]/gu, "")            // Scissors
      .replace(/[\u{2705}]/gu, "")            // Check mark
      .replace(/[\u{2708}-\u{270D}]/gu, "")   // Airplane to Writing hand
      .replace(/[\u{270F}]/gu, "")            // Pencil
      .replace(/[\u{2712}]/gu, "")            // Black nib
      .replace(/[\u{2714}]/gu, "")            // Check mark
      .replace(/[\u{2716}]/gu, "")            // X mark
      .replace(/[\u{271D}]/gu, "")            // Latin cross
      .replace(/[\u{2721}]/gu, "")            // Star of David
      .replace(/[\u{2728}]/gu, "")            // Sparkles
      .replace(/[\u{2733}-\u{2734}]/gu, "")   // Eight spoked asterisk
      .replace(/[\u{2744}]/gu, "")            // Snowflake
      .replace(/[\u{2747}]/gu, "")            // Sparkle
      .replace(/[\u{274C}]/gu, "")            // Cross mark
      .replace(/[\u{274E}]/gu, "")            // Cross mark
      .replace(/[\u{2753}-\u{2755}]/gu, "")   // Question marks
      .replace(/[\u{2757}]/gu, "")            // Exclamation mark
      .replace(/[\u{2763}-\u{2764}]/gu, "")   // Heart exclamation, Heart
      .replace(/[\u{2795}-\u{2797}]/gu, "")   // Plus, Minus, Division
      .replace(/[\u{27A1}]/gu, "")            // Right arrow
      .replace(/[\u{27B0}]/gu, "")            // Curly loop
      .replace(/[\u{27BF}]/gu, "")            // Double curly loop
      .replace(/[\u{2934}-\u{2935}]/gu, "")   // Arrows
      .replace(/[\u{2B05}-\u{2B07}]/gu, "")   // Arrows
      .replace(/[\u{2B1B}-\u{2B1C}]/gu, "")   // Squares
      .replace(/[\u{2B50}]/gu, "")            // Star
      .replace(/[\u{2B55}]/gu, "")            // Circle
      .replace(/[\u{3030}]/gu, "")            // Wavy dash
      .replace(/[\u{303D}]/gu, "")            // Part alternation mark
      .replace(/[\u{3297}]/gu, "")            // Circled Ideograph Congratulation
      .replace(/[\u{3299}]/gu, "")            // Circled Ideograph Secret
      // Special symbols (excluding punctuation)
      .replace(/[★☆●○■□▲△▼▽◆◇♠♣♥♦♤♧♡♢]/g, "")
      .replace(/[※†‡§¶©®™℃℉№]/g, "")
      .replace(/[←→↑↓↖↗↘↙⇐⇒⇑⇓]/g, "")
      .replace(/[♩♪♫♬♭♮♯]/g, "")
      .replace(/[✓✔✕✖✗✘]/g, "")
      .replace(/[★☆✡✦✧✩✪✫✬✭✮✯✰]/g, "")
      .replace(/[➀➁➂➃➄➅➆➇➈➉]/g, "")
      .replace(/[➊➋➌➍➎➏➐➑➒➓]/g, "")
      .replace(/[㊀㊁㊂㊃㊄㊅㊆㊇㊈㊉]/g, "")
      .replace(/[Ⅰ Ⅱ Ⅲ Ⅳ Ⅴ Ⅵ Ⅶ Ⅷ Ⅸ Ⅹ Ⅺ Ⅻ]/g, "")
      .replace(/[ⅰ ⅱ ⅲ ⅳ ⅴ ⅵ ⅶ ⅷ ⅸ ⅹ ⅺ ⅻ]/g, "")
      // Markdown formatting symbols
      .replace(/[#*_~`|]/g, "")
      // Clean up multiple spaces
      .replace(/\s+/g, " ")
      .trim();
    
    return filtered;
  }
}
export default TTSUtil;
