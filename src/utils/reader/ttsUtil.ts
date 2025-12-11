import { Howl } from "howler";
import PluginModel from "../../models/Plugin";
import { getAllVoices } from "../common";
import toast from "react-hot-toast";
import { ConfigService } from "../../assets/lib/kookit-extra-browser.min";

// Audio cache item interface
interface AudioCacheItem {
  index: number;
  text: string;
  audioPath: string | null;
  status: "pending" | "caching" | "cached" | "error";
  retryCount: number;
}

// Event emitter for audio cache status
type CacheEventCallback = (index: number, status: string) => void;

class TTSUtil {
  static player: any;
  static currentAudioPath: string = "";
  static audioPaths: string[] = [];
  static isPaused: boolean = false;
  
  // New: Audio queue management
  static audioQueue: AudioCacheItem[] = [];
  static cacheEventCallbacks: CacheEventCallback[] = [];
  static currentPlayIndex: number = 0;
  static isCaching: boolean = false;
  static isBatchProcessing: boolean = false; // Lock to prevent concurrent processBatch
  
  // Configuration
  static readonly MAX_CONCURRENT_CACHE = 3; // Maximum parallel cache requests
  static readonly MIN_BUFFER_SIZE = 5; // Minimum sentences to buffer ahead
  static readonly MAX_BUFFER_SIZE = 10; // Maximum sentences to cache ahead (prevent over-caching)
  static readonly MAX_RETRY_COUNT = 3; // Maximum retry attempts
  static readonly RETRY_DELAY_BASE = 500; // Base delay for exponential backoff (ms)
  
  // Register callback for cache events
  static onCacheEvent(callback: CacheEventCallback) {
    this.cacheEventCallbacks.push(callback);
  }
  
  // Remove callback
  static offCacheEvent(callback: CacheEventCallback) {
    this.cacheEventCallbacks = this.cacheEventCallbacks.filter(cb => cb !== callback);
  }
  
  // Emit cache event
  static emitCacheEvent(index: number, status: string) {
    this.cacheEventCallbacks.forEach(cb => cb(index, status));
  }
  
  // Check if audio at index is ready
  static isAudioReady(index: number): boolean {
    const item = this.audioQueue[index];
    return item && item.status === "cached" && item.audioPath !== null;
  }
  
  // Wait for audio to be ready with timeout
  static async waitForAudio(index: number, timeout: number = 30000): Promise<boolean> {
    const startTime = Date.now();
    
    while (Date.now() - startTime < timeout) {
      if (this.isAudioReady(index)) {
        return true;
      }
      
      const item = this.audioQueue[index];
      if (item && item.status === "error" && item.retryCount >= this.MAX_RETRY_COUNT) {
        return false; // Permanently failed
      }
      
      // Use event-driven waiting instead of polling
      await new Promise<void>((resolve) => {
        const checkCallback = (idx: number, status: string) => {
          if (idx === index && (status === "cached" || status === "error")) {
            this.offCacheEvent(checkCallback);
            resolve();
          }
        };
        this.onCacheEvent(checkCallback);
        
        // Fallback timeout to prevent hanging
        setTimeout(() => {
          this.offCacheEvent(checkCallback);
          resolve();
        }, 100);
      });
    }
    
    return this.isAudioReady(index);
  }

  static async readAloud(currentIndex: number) {
    return new Promise<string>(async (resolve) => {
      // Update current play index for prefetch logic
      this.currentPlayIndex = currentIndex;
      
      // Wait for audio to be ready
      const isReady = await this.waitForAudio(currentIndex);
      
      if (!isReady) {
        resolve("loaderror");
        return;
      }
      
      let audioPath = this.audioQueue[currentIndex]?.audioPath || this.audioPaths[currentIndex];
      if (!audioPath) {
        resolve("loaderror");
        return;
      }
      // Ensure file:// protocol for local paths in Electron
      let audioSrc = audioPath;
      if (audioPath && !audioPath.startsWith("http") && !audioPath.startsWith("file://")) {
        audioSrc = "file://" + audioPath;
      }
      var sound = new Howl({
        src: [audioSrc],
        onloaderror: (id, err) => {
          console.error("TTSUtil load error:", err);
          resolve("loaderror");
        },
        onload: async () => {
          this.player.play();
          resolve("load");
        },
      });
      this.player = sound;
      
      // Trigger prefetch for upcoming sentences
      this.triggerPrefetch();
    });
  }
  
  // Trigger prefetch of upcoming audio
  static triggerPrefetch() {
    if (this.isPaused || !this.isCaching) return;
    
    const prefetchEnd = Math.min(
      this.currentPlayIndex + this.MIN_BUFFER_SIZE,
      this.audioQueue.length
    );
    
    for (let i = this.currentPlayIndex; i < prefetchEnd; i++) {
      const item = this.audioQueue[i];
      if (item && item.status === "pending") {
        // Will be picked up by the caching loop
      }
    }
  }
  
  // Generate single audio with retry logic
  static async generateSingleAudio(
    item: AudioCacheItem,
    plugin: any,
    voice: any,
    speed: number
  ): Promise<string | null> {
    const maxRetries = this.MAX_RETRY_COUNT;
    
    for (let attempt = 0; attempt < maxRetries; attempt++) {
      if (this.isPaused) return null;
      
      try {
        let processedText = item.text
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
          return audioPath;
        }
      } catch (err) {
        item.retryCount = attempt + 1;
        
        if (attempt < maxRetries - 1) {
          // Exponential backoff delay before retry
          const delay = this.RETRY_DELAY_BASE * Math.pow(2, attempt);
          await new Promise(resolve => setTimeout(resolve, delay));
        } else {
          // Final attempt failed
          const errMsg = (err && (err as any).message) || String(err);
          console.error(`TTS failed after ${maxRetries} attempts:`, errMsg);
          toast.error(`TTS failed: ${errMsg}`);
        }
      }
    }
    
    return null;
  }
  
  // Parallel audio caching with controlled concurrency
  static async cacheAudioParallel(
    nodeList: string[],
    voiceIndex: number,
    speed: number,
    plugins: PluginModel[],
    startIndex: number = 0
  ) {
    this.isPaused = false;
    this.isCaching = true;
    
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
    
    // Initialize audio queue for new sentences
    for (let i = 0; i < nodeList.length; i++) {
      const queueIndex = startIndex + i;
      if (!this.audioQueue[queueIndex]) {
        this.audioQueue[queueIndex] = {
          index: queueIndex,
          text: nodeList[i],
          audioPath: null,
          status: "pending",
          retryCount: 0,
        };
      }
    }
    
    // Process items with controlled concurrency
    const processBatch = async () => {
      // Prevent concurrent processBatch calls
      if (this.isBatchProcessing) {
        return;
      }
      this.isBatchProcessing = true;
      
      try {
        while (!this.isPaused) {
          // Only cache items within MAX_BUFFER_SIZE ahead of current play position
          const maxCacheIndex = this.currentPlayIndex + this.MAX_BUFFER_SIZE;
          
          // Find pending items, prioritizing those closer to current play position
          // Only cache items that are ahead of current position and within buffer limit
          const pendingItems = this.audioQueue
            .filter(item => item && item.status === "pending" && 
                    item.index >= this.currentPlayIndex && 
                    item.index < maxCacheIndex)
            .sort((a, b) => {
              // Prioritize items closer to current play position
              const distA = Math.abs(a.index - this.currentPlayIndex);
              const distB = Math.abs(b.index - this.currentPlayIndex);
              return distA - distB;
            })
            .slice(0, this.MAX_CONCURRENT_CACHE);
          
          if (pendingItems.length === 0) {
            // Check if there are still pending items beyond the buffer
            // If so, wait and check again when play position advances
            const hasPendingAhead = this.audioQueue.some(
              item => item && item.status === "pending" && item.index >= maxCacheIndex
            );
            if (hasPendingAhead) {
              // Wait a bit and check again - play position may have advanced
              await new Promise(resolve => setTimeout(resolve, 200));
              continue;
            }
            break;
          }
          
          // Mark items as caching
          pendingItems.forEach(item => {
            item.status = "caching";
          });
          
          // Process in parallel
          const promises = pendingItems.map(async (item) => {
            const audioPath = await this.generateSingleAudio(item, plugin, voice, speed);
            
            if (audioPath) {
              item.audioPath = audioPath;
              item.status = "cached";
              // Also update legacy audioPaths array for compatibility
              this.audioPaths[item.index] = audioPath;
            } else {
              item.status = "error";
            }
            
            this.emitCacheEvent(item.index, item.status);
          });
          
          await Promise.all(promises);
        }
      } finally {
        this.isBatchProcessing = false;
      }
    };
    
    await processBatch();
    this.isCaching = false;
  }
  
  // Legacy cacheAudio method for backward compatibility
  static async cacheAudio(
    nodeList: string[],
    voiceIndex: number,
    speed: number,
    plugins: PluginModel[]
  ) {
    // Use the new parallel caching method
    await this.cacheAudioParallel(nodeList, voiceIndex, speed, plugins, this.audioQueue.length);
  }
  
  static async pauseAudio() {
    if (this.player && this.player.stop) {
      this.player.stop();
      this.isPaused = true;
      this.isCaching = false;
      this.isBatchProcessing = false;
      setTimeout(() => {
        window.require("electron").ipcRenderer.invoke("clear-tts");
        this.audioPaths = [];
        this.audioQueue = [];
        this.currentPlayIndex = 0;
        this.cacheEventCallbacks = [];
      }, 1000);
    }
  }
  static getAudioPaths() {
    return this.audioPaths;
  }
  static setAudioPaths() {
    this.audioPaths = [];
    this.audioQueue = [];
    this.currentPlayIndex = 0;
    this.isBatchProcessing = false;
  }
  static getPlayer() {
    return this.player;
  }
  static getVoiceList(plugins: PluginModel[]) {
    let voices = getAllVoices(plugins);
    return [...voices, { name: "Add new voice", url: "", type: "" }];
  }
  
  // Get queue status for debugging
  static getQueueStatus() {
    return {
      total: this.audioQueue.length,
      cached: this.audioQueue.filter(i => i?.status === "cached").length,
      caching: this.audioQueue.filter(i => i?.status === "caching").length,
      pending: this.audioQueue.filter(i => i?.status === "pending").length,
      error: this.audioQueue.filter(i => i?.status === "error").length,
      currentPlayIndex: this.currentPlayIndex,
    };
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
