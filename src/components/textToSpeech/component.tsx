import React from "react";
import { TextToSpeechProps, TextToSpeechState } from "./interface";
import { Trans } from "react-i18next";
import { speedList } from "../../constants/dropdownList";
import { ConfigService } from "../../assets/lib/kookit-extra-browser.min";
import {
  checkPlugin,
  getAllVoices,
  getWebsiteUrl,
  handleContextMenu,
  sleep,
  splitSentences,
} from "../../utils/common";
import { isElectron } from "react-device-detect";
import toast from "react-hot-toast";
import TTSUtil from "../../utils/reader/ttsUtil";
import "./textToSpeech.css";
import { openExternalUrl } from "../../utils/common";
import DatabaseService from "../../utils/storage/databaseService";
declare var window: any;
declare var global: any;

// Prefetch threshold: start prefetching next page when progress reaches this percentage
const PREFETCH_THRESHOLD = 0.7;

class TextToSpeech extends React.Component<
  TextToSpeechProps,
  TextToSpeechState
> {
  nodeList: string[];
  voices: any;
  customVoices: any;
  nativeVoices: any;
  // New: Track next page content for prefetching
  nextPageNodeList: string[];
  isPrefetchingNextPage: boolean;
  currentPageLength: number;
  constructor(props: TextToSpeechProps) {
    super(props);
    this.state = {
      isSupported: false,
      isAudioOn: false,
      isAddNew: false,
    };
    this.nodeList = [];
    this.voices = [];
    this.customVoices = [];
    this.nativeVoices = [];
    // Initialize prefetch properties
    this.nextPageNodeList = [];
    this.isPrefetchingNextPage = false;
    this.currentPageLength = 0;
  }
  async componentDidMount() {
    if ("speechSynthesis" in window) {
      this.setState({ isSupported: true });
    }
    if (this.state.isAudioOn) {
      window.speechSynthesis && window.speechSynthesis.cancel();
      this.setState({ isAudioOn: false });
      this.nodeList = [];
    }
    const setSpeech = () => {
      return new Promise((resolve) => {
        let synth = window.speechSynthesis;
        let id;
        if (synth) {
          id = setInterval(() => {
            if (synth.getVoices().length !== 0) {
              resolve(synth.getVoices());
              clearInterval(id);
            } else {
              this.setState({ isSupported: false });
            }
          }, 10);
        }
      });
    };
    this.nativeVoices = await setSpeech();
    
    // Pre-load plugin voice lists on mount for faster TTS startup
    if (isElectron && this.props.plugins) {
      try {
        const { ipcRenderer } = window.require("electron");
        for (let plugin of this.props.plugins.filter((p) => p.type === "voice")) {
          if (!plugin.voiceList || (Array.isArray(plugin.voiceList) && plugin.voiceList.length === 0)) {
            const configParam: any = plugin.config || {};
            configParam.pluginKey = plugin.key;
            let voiceList = [];
            try {
              voiceList = await ipcRenderer.invoke("get-tts-voices", plugin, configParam);
            } catch (err) {
              console.error("pre-fetch plugin voices failed for plugin", plugin.key, err);
            }
            if (voiceList && voiceList.length > 0) {
              (plugin as any).voiceList = voiceList;
            }
          }
        }
        // Update custom voices
        this.customVoices = TTSUtil.getVoiceList(this.props.plugins);
        this.voices = [...this.nativeVoices, ...this.customVoices];
      } catch (err) {
        console.error("pre-fetch voices error:", err);
      }
    }
  }
  componentDidUpdate(prevProps: TextToSpeechProps) {
    if (prevProps.plugins !== this.props.plugins) {
      // refresh custom voices
      this.customVoices = TTSUtil.getVoiceList(this.props.plugins);
      if (this.state.isAudioOn) {
        this.voices = [...this.nativeVoices, ...this.customVoices];
        // trigger re-render to update dropdown
        this.setState({});
      }
    }
  }
  handleChangeAudio = () => {
    this.setState({ isAddNew: false });
    if (this.state.isAudioOn) {
      window.speechSynthesis && window.speechSynthesis.cancel();
      TTSUtil.pauseAudio();
      this.setState({ isAudioOn: false });
      this.nodeList = [];
    } else {
      if (isElectron) {
        this.customVoices = TTSUtil.getVoiceList(this.props.plugins);
        this.voices = [...this.nativeVoices, ...this.customVoices];
        
        // Check if any plugin needs voice list fetch
        const pluginsNeedingFetch = this.props.plugins.filter(
          (p) => p.type === "voice" && (!p.voiceList || (Array.isArray(p.voiceList) && p.voiceList.length === 0))
        );
        
        if (pluginsNeedingFetch.length > 0) {
          // Need to fetch voices first, then start speech
          (async () => {
            try {
              const { ipcRenderer } = window.require("electron");
              for (let plugin of pluginsNeedingFetch) {
                const configParam: any = plugin.config || {};
                configParam.pluginKey = plugin.key;
                let voiceList = [];
                try {
                  voiceList = await ipcRenderer.invoke("get-tts-voices", plugin, configParam);
                } catch (err) {
                  console.error("fetch plugin voices failed for plugin", plugin.key, err);
                }
                if (voiceList && voiceList.length > 0) {
                  (plugin as any).voiceList = voiceList;
                }
              }
              // rebuild customVoices after fetching
              this.customVoices = TTSUtil.getVoiceList(this.props.plugins);
              this.voices = [...this.nativeVoices, ...this.customVoices];
              // force update UI
              this.setState({});
              
              // Now start speech with correct voice list
              if (
                this.voices.length === 0 &&
                getAllVoices(this.props.plugins).length === 0
              ) {
                this.setState({ isAddNew: true });
                return;
              }
              this.handleStartSpeech();
            } catch (err) {
              console.error(err);
            }
          })();
          // Don't start speech yet - wait for async fetch to complete
          return;
        }
        
        // Voices already loaded, can start immediately
      } else {
        this.voices = this.nativeVoices;
      }
      if (
        this.voices.length === 0 &&
        getAllVoices(this.props.plugins).length === 0
      ) {
        this.setState({ isAddNew: true });
        return;
      }
      this.handleStartSpeech();
    }
  };
  handleStartSpeech = () => {
    this.setState({ isAudioOn: true }, () => {
      this.handleAudio();
    });
  };
  handleAudio = async () => {
    this.nodeList = await this.handleGetText();
    let voiceIndex = parseInt(ConfigService.getReaderConfig("voiceIndex")) || 0;
    if (
      voiceIndex > this.nativeVoices.length - 1 &&
      getAllVoices(this.props.plugins).length > 0
    ) {
      await this.handleCustomRead();
    } else {
      await this.handleSystemRead(0);
    }
  };
  handleGetText = async () => {
    if (ConfigService.getReaderConfig("isSliding") === "yes") {
      await sleep(1000);
    }
    let nodeTextList = (await this.props.htmlBook.rendition.audioText()).filter(
      (item: string) => item && item.trim()
    );
    this.nodeList = nodeTextList;
    if (
      this.props.currentBook.format === "PDF" &&
      ConfigService.getReaderConfig("isConvertPDF") !== "yes"
    ) {
    } else {
      let rawNodeList = nodeTextList.map((text) => {
        return splitSentences(text);
      });
      this.nodeList = rawNodeList.flat();
    }

    if (this.nodeList.length === 0) {
      if (
        this.props.currentBook.format === "PDF" &&
        ConfigService.getReaderConfig("isConvertPDF") !== "yes"
      ) {
        let currentPosition = this.props.htmlBook.rendition.getPosition();
        await this.props.htmlBook.rendition.goToChapterIndex(
          parseInt(currentPosition.chapterDocIndex) +
            (this.props.readerMode === "double" ? 2 : 1)
        );
      } else {
        await this.props.htmlBook.rendition.next();
      }

      this.nodeList = await this.handleGetText();
    }
    
    // Store current page length for prefetch trigger calculation
    this.currentPageLength = this.nodeList.length;
    
    return this.nodeList;
  };
  
  // New: Prefetch next page content and start caching audio
  handlePrefetchNextPage = async () => {
    if (this.isPrefetchingNextPage || !this.state.isAudioOn) {
      return;
    }
    
    this.isPrefetchingNextPage = true;
    
    try {
      // Store current position
      const currentPosition = this.props.htmlBook.rendition.getPosition();
      
      // Temporarily navigate to next page to get content
      if (
        this.props.currentBook.format === "PDF" &&
        ConfigService.getReaderConfig("isConvertPDF") !== "yes"
      ) {
        await this.props.htmlBook.rendition.goToChapterIndex(
          parseInt(currentPosition.chapterDocIndex) +
            (this.props.readerMode === "double" ? 2 : 1)
        );
      } else {
        await this.props.htmlBook.rendition.next();
      }
      
      // Small delay to ensure content is loaded
      await sleep(100);
      
      // Get next page text
      let nextNodeTextList = (await this.props.htmlBook.rendition.audioText()).filter(
        (item: string) => item && item.trim()
      );
      
      if (
        this.props.currentBook.format !== "PDF" ||
        ConfigService.getReaderConfig("isConvertPDF") === "yes"
      ) {
        let rawNodeList = nextNodeTextList.map((text) => {
          return splitSentences(text);
        });
        nextNodeTextList = rawNodeList.flat();
      }
      
      this.nextPageNodeList = nextNodeTextList;
      
      // Navigate back to current position
      if (
        this.props.currentBook.format === "PDF" &&
        ConfigService.getReaderConfig("isConvertPDF") !== "yes"
      ) {
        await this.props.htmlBook.rendition.goToChapterIndex(
          parseInt(currentPosition.chapterDocIndex)
        );
      } else {
        await this.props.htmlBook.rendition.prev();
      }
      
      // Start caching next page audio in background if we have content
      if (this.nextPageNodeList.length > 0 && isElectron) {
        let voiceIndex = parseInt(ConfigService.getReaderConfig("voiceIndex")) || 0;
        let speed = parseFloat(ConfigService.getReaderConfig("voiceSpeed")) || 1;
        
        if (voiceIndex > this.nativeVoices.length - 1 && getAllVoices(this.props.plugins).length > 0) {
          // Start caching next page sentences (they will be added to the queue)
          const startIndex = TTSUtil.audioQueue.length;
          TTSUtil.cacheAudioParallel(
            this.nextPageNodeList,
            voiceIndex - this.nativeVoices.length,
            speed * 100 - 100,
            this.props.plugins,
            startIndex
          );
        }
      }
    } catch (err) {
      console.error("Prefetch next page error:", err);
    }
    
    this.isPrefetchingNextPage = false;
  };
  
  // Check if we should trigger prefetch based on current progress
  shouldTriggerPrefetch = (currentIndex: number): boolean => {
    if (this.currentPageLength === 0) return false;
    const progress = currentIndex / this.currentPageLength;
    return progress >= PREFETCH_THRESHOLD && !this.isPrefetchingNextPage && this.nextPageNodeList.length === 0;
  };
  async handleCustomRead() {
    let voiceIndex = parseInt(ConfigService.getReaderConfig("voiceIndex")) || 0;
    let speed = parseFloat(ConfigService.getReaderConfig("voiceSpeed")) || 1;
    TTSUtil.setAudioPaths();
    
    // Reset prefetch state for new page
    this.nextPageNodeList = [];
    this.isPrefetchingNextPage = false;
    
    // Start parallel caching of all sentences immediately
    // The new cacheAudioParallel will handle concurrent requests efficiently
    TTSUtil.cacheAudioParallel(
      this.nodeList,
      voiceIndex - this.nativeVoices.length,
      speed * 100 - 100,
      this.props.plugins,
      0
    );

    for (let index = 0; index < this.nodeList.length; index++) {
      let currentText = this.nodeList[index];
      let style = "background: #f3a6a68c;";
      this.props.htmlBook.rendition.highlightAudioNode(currentText, style);

      // Trigger prefetch when we reach the threshold
      if (this.shouldTriggerPrefetch(index)) {
        this.handlePrefetchNextPage();
      }

      // The new readAloud method will wait for audio using event-driven approach
      // No more setTimeout polling needed
      let res = await this.handleSpeech(
        index,
        parseInt(ConfigService.getReaderConfig("voiceIndex")) || 0,
        parseFloat(ConfigService.getReaderConfig("voiceSpeed")) || 1
      );
      let visibleTextList = await this.props.htmlBook.rendition.visibleText();
      let lastVisibleTextList = visibleTextList;
      if (
        this.props.currentBook.format === "PDF" &&
        ConfigService.getReaderConfig("isConvertPDF") !== "yes"
      ) {
      } else {
        lastVisibleTextList = splitSentences(
          visibleTextList[visibleTextList.length - 1]
        );
      }

      if (
        this.nodeList[index] ===
        lastVisibleTextList[lastVisibleTextList.length - 1]
      ) {
        if (
          this.props.currentBook.format === "PDF" &&
          ConfigService.getReaderConfig("isConvertPDF") !== "yes"
        ) {
          let currentPosition = this.props.htmlBook.rendition.getPosition();
          await this.props.htmlBook.rendition.goToChapterIndex(
            parseInt(currentPosition.chapterDocIndex) +
              (this.props.readerMode === "double" ? 2 : 1)
          );
        } else {
          await this.props.htmlBook.rendition.next();
        }
        
        // If we have prefetched content, use it for the next page
        if (this.nextPageNodeList.length > 0) {
          this.nodeList = this.nextPageNodeList;
          this.nextPageNodeList = [];
          this.currentPageLength = this.nodeList.length;
          // Audio is already being cached by the prefetch, continue playing
        }
      }
      if (res === "end") {
        break;
      }
    }
    if (this.state.isAudioOn && this.props.isReading) {
      isElectron &&
        (await window.require("electron").ipcRenderer.invoke("clear-tts"));
      let position = this.props.htmlBook.rendition.getPosition();
      ConfigService.setObjectConfig(
        this.props.currentBook.key,
        position,
        "recordLocation"
      );
      this.nodeList = [];
      await this.handleAudio();
    }
  }
  async handleSystemRead(index) {
    if (index >= this.nodeList.length) {
      this.nodeList = [];
      await this.handleAudio();
      return;
    }
    let currentText = this.nodeList[index];
    let style = "background: #f3a6a68c;";
    this.props.htmlBook.rendition.highlightAudioNode(currentText, style);

    let res = await this.handleSystemSpeech(
      index,
      parseInt(ConfigService.getReaderConfig("voiceIndex")) || 0,
      parseFloat(ConfigService.getReaderConfig("voiceSpeed")) || 1
    );

    if (res === "start") {
      let visibleTextList = await this.props.htmlBook.rendition.visibleText();
      let lastVisibleTextList = visibleTextList;
      if (
        this.props.currentBook.format === "PDF" &&
        ConfigService.getReaderConfig("isConvertPDF") !== "yes"
      ) {
      } else {
        lastVisibleTextList = splitSentences(
          visibleTextList[visibleTextList.length - 1]
        );
      }
      if (
        this.nodeList[index] ===
        lastVisibleTextList[lastVisibleTextList.length - 1]
      ) {
        if (
          this.props.currentBook.format === "PDF" &&
          ConfigService.getReaderConfig("isConvertPDF") !== "yes"
        ) {
          let currentPosition = this.props.htmlBook.rendition.getPosition();
          await this.props.htmlBook.rendition.goToChapterIndex(
            parseInt(currentPosition.chapterDocIndex) +
              (this.props.readerMode === "double" ? 2 : 1)
          );
        } else {
          await this.props.htmlBook.rendition.next();
        }
      }
      if (
        this.state.isAudioOn &&
        this.props.isReading &&
        index === this.nodeList.length
      ) {
        let position = this.props.htmlBook.rendition.getPosition();
        ConfigService.setObjectConfig(
          this.props.currentBook.key,
          position,
          "recordLocation"
        );
        this.nodeList = [];
        await this.handleAudio();
        return;
      }
      index++;
      await this.handleSystemRead(index);
    } else if (res === "end") {
      return;
    }
  }
  handleSpeech = async (index: number, _voiceIndex: number, _speed: number) => {
    return new Promise<string>(async (resolve) => {
      let res = await TTSUtil.readAloud(index);
      if (res === "loaderror") {
        resolve("start");
      } else {
        let player = TTSUtil.getPlayer();
        player.on("end", async () => {
          if (!(this.state.isAudioOn && this.props.isReading)) {
            resolve("end");
          }
          resolve("start");
        });
      }
    });
  };
  handleSystemSpeech = async (
    index: number,
    voiceIndex: number,
    speed: number
  ) => {
    return new Promise<string>(async (resolve) => {
      var msg = new SpeechSynthesisUtterance();
      msg.text = this.nodeList[index]
        .replace(/\s\s/g, "")
        .replace(/\r/g, "")
        .replace(/\n/g, "")
        .replace(/\t/g, "")
        .replace(/&/g, "")
        .replace(/\f/g, "");

      msg.voice = this.nativeVoices[voiceIndex];
      msg.rate = speed;
      window.speechSynthesis && window.speechSynthesis.cancel();
      window.speechSynthesis.speak(msg);
      msg.onerror = (err) => {
        console.error(err);
        resolve("end");
      };

      msg.onend = async () => {
        if (!(this.state.isAudioOn && this.props.isReading)) {
          resolve("end");
        }
        resolve("start");
      };
    });
  };
  render() {
    return (
      <>
        {
          <>
            <div className="single-control-switch-container">
              <span className="single-control-switch-title">
                <Trans>Turn on text-to-speech</Trans>
              </span>

              <span
                className="single-control-switch"
                onClick={() => {
                  this.handleChangeAudio();
                }}
                style={this.state.isAudioOn ? {} : { opacity: 0.6 }}
              >
                <span
                  className="single-control-button"
                  style={
                    this.state.isAudioOn
                      ? {
                          transform: "translateX(20px)",
                          transition: "transform 0.5s ease",
                        }
                      : {
                          transform: "translateX(0px)",
                          transition: "transform 0.5s ease",
                        }
                  }
                ></span>
              </span>
            </div>
            {this.state.isAudioOn && (
              <div
                className="setting-dialog-new-title"
                style={{
                  marginLeft: "20px",
                  width: "88%",
                  marginTop: "20px",
                  fontWeight: 500,
                }}
              >
                <Trans>Voice</Trans>
                <select
                  name=""
                  className="lang-setting-dropdown"
                  id="text-speech-voice"
                  value={
                    parseInt(
                      ConfigService.getReaderConfig("voiceIndex") || "0"
                    ) + ""
                  }
                  onChange={async (event) => {
                    const newValue = event.target.value;
                    if (newValue === this.voices.length - 1 + "") {
                      window.speechSynthesis && window.speechSynthesis.cancel();
                      await TTSUtil.pauseAudio();
                      this.setState({ isAddNew: true, isAudioOn: false });
                    } else {
                      ConfigService.setReaderConfig("voiceIndex", newValue);
                      // Rebuild voices in case voice lists changed
                      this.customVoices = TTSUtil.getVoiceList(this.props.plugins);
                      this.voices = [...this.nativeVoices, ...this.customVoices];
                      // Force UI update
                      this.setState({});
                      // If audio is playing, restart it with the selected voice
                      if (this.state.isAudioOn) {
                        window.speechSynthesis && window.speechSynthesis.cancel();
                        await TTSUtil.pauseAudio();
                        this.setState({ isAudioOn: false }, async () => {
                          await sleep(150);
                          // start over with the new voice
                          this.handleStartSpeech();
                        });
                      } else {
                        toast(this.props.t("Take effect immediately"));
                      }
                    }
                  }}
                >
                  {this.voices.map((item, index: number) => {
                    return (
                      <option
                        value={index}
                        key={item.name}
                        className="lang-setting-option"
                      >
                        {this.props.t(item.displayName || item.display || item.name)}
                      </option>
                    );
                  })}
                </select>
              </div>
            )}
            {this.state.isAudioOn && !this.state.isAddNew && (
              <div
                className="setting-dialog-new-title"
                style={{ marginLeft: "20px", width: "88%", fontWeight: 500 }}
              >
                <Trans>Speed</Trans>
                <select
                  name=""
                  id="text-speech-speed"
                  className="lang-setting-dropdown"
                  onChange={(event) => {
                    ConfigService.setReaderConfig(
                      "voiceSpeed",
                      event.target.value
                    );

                    toast(this.props.t("Take effect in a while"));
                  }}
                >
                  {speedList.option.map((item) => (
                    <option
                      value={item.value}
                      className="lang-setting-option"
                      key={item.value}
                      selected={
                        item.value ===
                        (ConfigService.getReaderConfig("voiceSpeed") || "1")
                      }
                    >
                      {item.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {this.state.isAddNew && (
              <div
                className="voice-add-new-container"
                style={{ marginLeft: "20px", width: "88%", fontWeight: 500 }}
              >
                <textarea
                  name="url"
                  placeholder={this.props.t(
                    "Paste the code of the plugin here, check out document to learn how to get more plugins"
                  )}
                  id="voice-add-content-box"
                  className="voice-add-content-box"
                  onContextMenu={() => {
                    handleContextMenu("voice-add-content-box");
                  }}
                  style={{ marginBottom: "10px" }}
                />

                <div
                  className="voice-add-confirm"
                  onClick={async () => {
                    let value: string = (
                      document.querySelector(
                        "#voice-add-content-box"
                      ) as HTMLTextAreaElement
                    ).value;
                    if (value) {
                      let plugin = JSON.parse(value);
                      plugin.key = plugin.identifier;
                      if (!(await checkPlugin(plugin))) {
                        toast.error(this.props.t("Plugin verification failed"));
                        return;
                      }
                      if (
                        plugin.type === "voice" &&
                        plugin.voiceList.length === 0
                      ) {
                        let voiceFunc = plugin.script;
                        // eslint-disable-next-line no-eval
                        eval(voiceFunc);
                        plugin.voiceList = await global.getTTSVoice(
                          plugin.config
                        );
                      }
                      if (
                        this.props.plugins.find(
                          (item) => item.key === plugin.key
                        )
                      ) {
                        await DatabaseService.updateRecord(plugin, "plugins");
                      } else {
                        await DatabaseService.saveRecord(plugin, "plugins");
                      }
                      this.props.handleFetchPlugins();
                      toast.success(this.props.t("Addition successful"));
                    }
                    this.setState({ isAddNew: false });
                  }}
                >
                  <Trans>Confirm</Trans>
                </div>
                <div className="voice-add-button-container">
                  <div
                    className="voice-add-cancel"
                    onClick={() => {
                      this.setState({ isAddNew: false });
                    }}
                  >
                    <Trans>Cancel</Trans>
                  </div>
                  <div
                    className="voice-add-cancel"
                    style={{ marginRight: "10px" }}
                    onClick={() => {
                      if (
                        ConfigService.getReaderConfig("lang") &&
                        ConfigService.getReaderConfig("lang").startsWith("zh")
                      ) {
                        openExternalUrl(getWebsiteUrl() + "/zh/plugin");
                      } else {
                        openExternalUrl(getWebsiteUrl() + "/en/plugin");
                      }
                    }}
                  >
                    <Trans>Document</Trans>
                  </div>
                </div>
              </div>
            )}
          </>
        }
      </>
    );
  }
}

export default TextToSpeech;
