import React from "react";
import { SettingInfoProps, SettingInfoState } from "./interface";
import { Trans } from "react-i18next";
import _ from "underscore";
import { themeList } from "../../../constants/themeList";
import toast from "react-hot-toast";
import {
  checkPlugin,
  getWebsiteUrl,
  handleContextMenu,
  openExternalUrl,
} from "../../../utils/common";
import { getStorageLocation } from "../../../utils/common";
import DatabaseService from "../../../utils/storage/databaseService";
import { ConfigService, TokenService } from "../../../assets/lib/kookit-extra-browser.min";
import { Howl } from "howler";
import { isElectron } from "react-device-detect";
declare var global: any;
class SettingDialog extends React.Component<
  SettingInfoProps,
  SettingInfoState
> {
  constructor(props: SettingInfoProps) {
    super(props);
    this.state = {
      isPreventTrigger:
        ConfigService.getReaderConfig("isPreventTrigger") === "yes",
      isPreventAdd: ConfigService.getReaderConfig("isPreventAdd") === "yes",
      isOpenBook: ConfigService.getReaderConfig("isOpenBook") === "yes",
      isDisablePopup: ConfigService.getReaderConfig("isDisablePopup") === "yes",
      isDeleteShelfBook:
        ConfigService.getReaderConfig("isDeleteShelfBook") === "yes",
      isHideShelfBook:
        ConfigService.getReaderConfig("isHideShelfBook") === "yes",
      isOpenInMain: ConfigService.getReaderConfig("isOpenInMain") === "yes",
      isPrecacheBook: ConfigService.getReaderConfig("isPrecacheBook") === "yes",
      appSkin: ConfigService.getReaderConfig("appSkin"),
      isUseBuiltIn: ConfigService.getReaderConfig("isUseBuiltIn") === "yes",
      isDisablePDFCover:
        ConfigService.getReaderConfig("isDisablePDFCover") === "yes",
      currentThemeIndex: _.findLastIndex(themeList, {
        name: ConfigService.getReaderConfig("themeColor"),
      }),
      storageLocation: getStorageLocation() || "",
      isAddNew: false,
      settingLogin: "",
      driveConfig: {},
      loginConfig: {},
      // azure tts configure modal states
      configureVisible: false,
      configurePlugin: null,
      configureRegion: "",
      configureVoiceName: "",
      configureApiKey: "",
      configureVoiceList: [],
      apiKeySaved: false,
      showOnlyChineseVoices: true,
    } as any;
  }

  handleRest = (_bool: boolean) => {
    toast.success(this.props.t("Change successful"));
  };
  handleSetting = (stateName: string) => {
    this.setState({ [stateName]: !this.state[stateName] } as any);
    ConfigService.setReaderConfig(
      stateName,
      this.state[stateName] ? "no" : "yes"
    );
    this.handleRest(this.state[stateName]);
  };
  render() {
    return (
      <>
        {this.props.plugins &&
          (this.props.plugins.length === 0 || this.state.isAddNew) && (
            <div
              className="voice-add-new-container"
              style={{
                marginLeft: "25px",
                width: "calc(100% - 50px)",
                fontWeight: 500,
              }}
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
              />
              <div className="token-dialog-button-container">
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
                      if (plugin.type === "voice" && !isElectron) {
                        toast.error(
                          this.props.t(
                            "Only desktop version supports TTS plugin"
                          )
                        );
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
            </div>
          )}
        {this.props.plugins &&
          this.props.plugins.map((item) => {
            return (
              <div className="setting-dialog-new-title" key={item.key}>
                <span>
                  <span
                    className={`icon-${
                      item.type === "dictionary"
                        ? "dict"
                        : item.type === "voice"
                        ? "speaker"
                        : item.type === "translation"
                        ? "translation"
                        : "ai-assist"
                    } setting-plugin-icon`}
                  ></span>
                  <span className="setting-plugin-name">
                    {this.props.t(item.displayName)}
                  </span>
                </span>

                {!item.key.startsWith("official") && (
                  <span
                    className="change-location-button"
                    onClick={async () => {
                      await DatabaseService.deleteRecord(item.key, "plugins");
                      this.props.handleFetchPlugins();
                      toast.success(this.props.t("Deletion successful"));
                    }}
                  >
                    <Trans>Delete</Trans>
                  </span>
                )}

                {item.type === "voice" && isElectron && (
                  <span
                    className="change-location-button"
                    onClick={async () => {
                      this.setState({
                        configureVisible: true,
                        configurePlugin: item,
                        configureRegion: ((item.config as any) && (item.config as any).region) || "",
                        configureVoiceName: ((item.config as any) && (item.config as any).voiceName) || "",
                        configureApiKey: "",
                        configureVoiceList: [],                        apiKeySaved: false,                      } as any);
                      try {
                        const { ipcRenderer } = window.require("electron");
                        let configParam: any = (item.config as any) || {};
                        configParam.pluginKey = item.key;
                        if (this.state.configureApiKey) {
                          configParam.apiKey = this.state.configureApiKey;
                        }
                        // if region is a placeholder like ${config.region}, warn user and fallback to empty
                        if (configParam.region && typeof configParam.region === 'string' && configParam.region.indexOf('${') !== -1) {
                          configParam.region = '';
                          toast.error(this.props.t('Invalid region, please input a valid region like eastus'));
                        }
                        let voiceList = await ipcRenderer.invoke("get-tts-voices", item, configParam);
                        if (this.state.showOnlyChineseVoices && voiceList && voiceList.length > 0) {
                          voiceList = voiceList.filter((v: any) => {
                            const locale = v.locale || v.language || "";
                            const name = (v.name || "").toLowerCase();
                            const displayName = ((v.displayName || v.display) || "").toLowerCase();
                            return (
                              locale.toLowerCase().startsWith("zh") ||
                              name.startsWith("zh") ||
                              displayName.includes("chinese") || displayName.includes("中文")
                            );
                          });
                        }
                        this.setState({ configureVoiceList: voiceList || [] } as any);
                        // check whether token exists
                        try {
                          const { TokenService } = await import("../../../assets/lib/kookit-extra-browser.min");
                          let pluginTokenKey = (item.config as any)?.tokenKey || (item.key + "_azureKey");
                          let savedVal = await TokenService.getToken(pluginTokenKey);
                          this.setState({ apiKeySaved: !!savedVal } as any);
                        } catch (err) {
                          console.error(err);
                        }
                        // if no voices found, provide a hint
                        if (!(this.state.configureVoiceList && this.state.configureVoiceList.length > 0)) {
                          toast.error(this.props.t('No voices found. Check region/API key or click Refresh voices.'));
                        }
                      } catch (err) {
                        console.error(err);
                        toast.error(this.props.t("Refresh failed") + ": " + (err && err.message ? err.message : ""));
                      }
                    }}
                  >
                    <Trans>Configure</Trans>
                  </span>
                )}
              </div>
            );
          })}

        {this.state.configureVisible && this.state.configurePlugin && (
          <div
            className="voice-add-new-container"
            style={{ marginLeft: "25px", width: "calc(100% - 50px)", fontWeight: 500 }}
          >
            <div style={{ marginBottom: 10, fontWeight: 700 }}>
              {this.props.t("Configure plugin")}: {this.state.configurePlugin.displayName}
            </div>
            <div style={{ marginBottom: 8 }}>
              <span style={{ marginRight: 8 }}>{this.props.t("Region")}</span>
              <input
                value={this.state.configureRegion}
                placeholder="china/eastus/eastus2/etc"
                onChange={(e) => this.setState({ configureRegion: e.target.value } as any)}
              />
            </div>
            <div style={{ marginBottom: 8 }}>
              <label style={{ marginRight: 12 }}>
                <input type="checkbox" checked={this.state.showOnlyChineseVoices} onChange={(e) => this.setState({ showOnlyChineseVoices: e.target.checked } as any)} />
                &nbsp;{this.props.t('Only Chinese voices')}
              </label>
              <div>
                <span style={{ marginRight: 8 }}>{this.props.t("Voice")}</span>
                <select
                  value={this.state.configureVoiceName}
                  onChange={(e) => this.setState({ configureVoiceName: e.target.value } as any)}
                >
                  <option value="">{this.props.t("Auto select voice")}</option>
                  {this.state.configureVoiceList && this.state.configureVoiceList.map((v: any) => (
                    <option key={v.name} value={v.name}>{this.props.t(v.displayName || v.display || v.name)}</option>
                  ))}
                </select>
              </div>
            </div>
            <div style={{ marginBottom: 8 }}>
              <span style={{ marginRight: 8 }}>{this.props.t("API Key Saved")}: {this.state.apiKeySaved ? this.props.t("Yes") : this.props.t("No")}</span>
            </div>
            <div style={{ marginBottom: 8 }}>
              <span style={{ marginRight: 8 }}>{this.props.t("Azure API Key")}</span>
              <input
                type="password"
                value={this.state.configureApiKey}
                placeholder={this.props.t("Enter API key (leave blank to keep existing)")}
                onChange={(e) => this.setState({ configureApiKey: e.target.value } as any)}
              />
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <div
                className="voice-add-confirm"
                onClick={async () => {
                  try {
                    const { TokenService } = await import("../../../assets/lib/kookit-extra-browser.min");
                    let plugin = this.state.configurePlugin;
                    if (!plugin) return;
                    plugin.config = plugin.config || {};
                    (plugin.config as any).region = this.state.configureRegion;
                    (plugin.config as any).voiceName = this.state.configureVoiceName;
                    // ensure tokenKey
                    let tokenKey = (plugin.config && (plugin.config as any).tokenKey) || (plugin.key + "_azureKey");
                    if (this.state.configureApiKey) {
                      await TokenService.setToken(tokenKey, this.state.configureApiKey);
                    }
                    (plugin.config as any).tokenKey = tokenKey;
                    // set default wrapper script for official azure plugin if missing
                    if (plugin.key === "official-azure-tts-plugin" && !(plugin as any).script) {
                      (plugin as any).script = `global.getTTSVoice = async function(config) { return await global.azureGetTTSVoices(config); }; global.getAudioPath = async function(text, speed, dirPath, config) { return await global.azureGetAudioPath(text, speed, dirPath, config); };`;
                    }

                    // attempt to fetch and save voiceList for plugin
                    try {
                      const { ipcRenderer } = window.require("electron");
                      let configParam = (plugin.config as any) || {};
                      configParam.pluginKey = plugin.key;
                      let voiceList = await ipcRenderer.invoke("get-tts-voices", plugin, configParam);
                      if (this.state.showOnlyChineseVoices && voiceList && voiceList.length > 0) {
                        voiceList = voiceList.filter((v: any) => {
                          const locale = v.locale || v.language || "";
                          const name = (v.name || "").toLowerCase();
                          const displayName = ((v.displayName || v.display) || "").toLowerCase();
                          return (
                            locale.toLowerCase().startsWith("zh") ||
                            name.startsWith("zh") ||
                            displayName.includes("chinese") || displayName.includes("中文")
                          );
                        });
                      }
                      (plugin as any).voiceList = voiceList || (plugin as any).voiceList;

                      // If user had selected a voiceName explicitly, validate it's present
                      if (this.state.configureVoiceName) {
                        const found = (this.state.configureVoiceList || voiceList || []).find((v: any) => (v.name || v.ShortName || v.Name) === this.state.configureVoiceName);
                        if (!found) {
                          toast.error(this.props.t("Selected voice is not available in the target region. Save aborted."));
                          return;
                        }
                      }
                    } catch (err) {
                      console.error(err);
                      toast.error(this.props.t("Refresh failed") + ": " + (err && err.message ? err.message : ""));
                      return;
                    }

                    await DatabaseService.updateRecord(plugin, "plugins");
                    this.props.handleFetchPlugins();
                    toast.success(this.props.t("Save successful"));
                    this.setState({ configureVisible: false, configurePlugin: null } as any);
                  } catch (err) {
                    console.error(err);
                    toast.error(this.props.t("Save failed"));
                  }
                }}
              >
                <Trans>Save</Trans>
              </div>
              <div
                className="voice-add-cancel"
                onClick={() => this.setState({ configureVisible: false, configurePlugin: null } as any)}
              >
                <Trans>Cancel</Trans>
              </div>
              <div
                className="voice-add-cancel"
                onClick={async () => {
                  // test: refresh voice list
                  try {
                    const { ipcRenderer } = window.require("electron");
                    let plugin = this.state.configurePlugin;
                    let configParam: any = (plugin.config as any) || {};
                    configParam.region = this.state.configureRegion;
                    configParam.pluginKey = plugin.key;
                    if (this.state.configureApiKey) {
                      configParam.apiKey = this.state.configureApiKey;
                    }
                    let voiceList = await ipcRenderer.invoke("get-tts-voices", plugin, configParam);
                    if (this.state.showOnlyChineseVoices && voiceList && voiceList.length > 0) {
                      voiceList = voiceList.filter((v: any) => {
                        const locale = v.locale || v.language || "";
                        const name = (v.name || "").toLowerCase();
                        const displayName = ((v.displayName || v.display) || "").toLowerCase();
                        return (
                          locale.toLowerCase().startsWith("zh") ||
                          name.startsWith("zh") ||
                          displayName.includes("chinese") || displayName.includes("中文")
                        );
                      });
                    }
                    this.setState({ configureVoiceList: voiceList || [] } as any);
                    toast.success(this.props.t("Refresh successful"));
                  } catch (err) {
                    console.error(err);
                    toast.error(this.props.t("Refresh failed") + ": " + (err && err.message ? err.message : ""));
                  }
                }}
              >
                <Trans>Refresh voices</Trans>
              </div>
              <div
                className="voice-add-cancel"
                onClick={async () => {
                  // Test TTS generation using current settings
                  try {
                    const { ipcRenderer } = window.require("electron");
                    let plugin = this.state.configurePlugin;
                    let configParam: any = (plugin.config as any) || {};
                    configParam.region = this.state.configureRegion;
                    configParam.pluginKey = plugin.key;
                    configParam.voiceName = this.state.configureVoiceName;
                    if (this.state.configureApiKey) {
                      configParam.apiKey = this.state.configureApiKey;
                    }
                    // test text
                    const testText = (ConfigService.getReaderConfig("lang") || "").startsWith("zh") ? "测试" : "This is a test";
                    const audioPath = await ipcRenderer.invoke("generate-tts", { text: testText, speed: 0, plugin, config: configParam });
                    if (audioPath && audioPath !== "loaderror") {
                      // play it
                      const snd = new Howl({
                        src: [audioPath],
                        onloaderror: (id, err) => {
                          console.error('Test TTS load error', err);
                          toast.error(this.props.t('Test TTS load failed'));
                        },
                        onload: () => {
                          snd.play();
                        },
                      });
                      toast.success(this.props.t('Test TTS succeeded'));
                    } else {
                      toast.error(this.props.t('Test TTS failed'));
                    }
                  } catch (err) {
                    console.error(err);
                    toast.error(this.props.t("Test TTS failed") + ": " + (err && err.message ? err.message : ""));
                  }
                }}
              >
                <Trans>Test TTS</Trans>
              </div>
              <div
                className="voice-add-cancel"
                onClick={async () => {
                  // clear token
                  try {
                    const { TokenService } = await import("../../../assets/lib/kookit-extra-browser.min");
                    let plugin = this.state.configurePlugin;
                    if (!plugin || !plugin.config) return;
                    let tokenKey = plugin.config.tokenKey || (plugin.key + "_azureKey");
                    await TokenService.setToken(tokenKey, "");
                    plugin.config.tokenKey = undefined;
                    await DatabaseService.updateRecord(plugin, "plugins");
                    this.props.handleFetchPlugins();
                    this.setState({ configureVisible: false, configurePlugin: null } as any);
                    toast.success(this.props.t("Token cleared"));
                  } catch (err) {
                    console.error(err);
                    toast.error(this.props.t("Clear failed"));
                  }
                }}
              >
                <Trans>Clear Key</Trans>
              </div>
            </div>
          </div>
        )}

        {this.props.plugins && this.props.plugins.length > 0 && (
          <div
            className="setting-dialog-new-plugin"
            onClick={async () => {
              this.setState({ isAddNew: true });
            }}
          >
            <Trans>Add new plugin</Trans>
          </div>
        )}
      </>
    );
  }
}

export default SettingDialog;
