package com.sophia.messenger.translate

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.google.mlkit.common.model.DownloadConditions
import com.google.mlkit.common.model.RemoteModelManager
import com.google.mlkit.nl.languageid.LanguageIdentification
import com.google.mlkit.nl.languageid.LanguageIdentificationOptions
import com.google.mlkit.nl.languageid.LanguageIdentifier
import com.google.mlkit.nl.translate.TranslateLanguage
import com.google.mlkit.nl.translate.TranslateRemoteModel
import com.google.mlkit.nl.translate.Translation
import com.google.mlkit.nl.translate.Translator
import com.google.mlkit.nl.translate.TranslatorOptions
import java.util.concurrent.ConcurrentHashMap

/**
 * 100% on-device language identification and translation powered by Google ML Kit.
 * Message text never leaves the phone; only static language model packs are downloaded
 * once on first need (Wi-Fi preferred).
 */
class SophiaMlKitTranslateModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "SophiaMlKitTranslate"

  private val languageIdentifier: LanguageIdentifier by lazy {
    LanguageIdentification.getClient(
      LanguageIdentificationOptions.Builder()
        .setConfidenceThreshold(0.55f)
        .build()
    )
  }

  private val translators = ConcurrentHashMap<String, Translator>()

  private fun resolveLanguage(code: String?): String? {
    if (code.isNullOrBlank()) return null
    val normalized = code.trim().lowercase().substringBefore("-").substringBefore("_")
    return TranslateLanguage.fromLanguageTag(normalized)
  }

  private fun getOrCreateTranslator(source: String, target: String): Translator {
    val key = "$source->$target"
    return translators.getOrPut(key) {
      val options = TranslatorOptions.Builder()
        .setSourceLanguage(source)
        .setTargetLanguage(target)
        .build()
      Translation.getClient(options)
    }
  }

  private fun buildConditions(requireWifi: Boolean): DownloadConditions {
    val builder = DownloadConditions.Builder()
    if (requireWifi) {
      builder.requireWifi()
    }
    return builder.build()
  }

  @ReactMethod
  fun identifyLanguage(text: String, promise: Promise) {
    val trimmed = text.trim()
    if (trimmed.length < 3) {
      promise.resolve(null)
      return
    }
    languageIdentifier.identifyLanguage(trimmed)
      .addOnSuccessListener { code ->
        if (code == null || code == "und") {
          promise.resolve(null)
        } else {
          promise.resolve(resolveLanguage(code))
        }
      }
      .addOnFailureListener { error ->
        promise.reject("mlkit_lang_id_failed", error.message ?: "Language identification failed", error)
      }
  }

  @ReactMethod
  fun isModelDownloaded(langCode: String, promise: Promise) {
    val resolved = resolveLanguage(langCode)
    if (resolved == null) {
      promise.resolve(false)
      return
    }
    val model = TranslateRemoteModel.Builder(resolved).build()
    RemoteModelManager.getInstance().isModelDownloaded(model)
      .addOnSuccessListener { downloaded -> promise.resolve(downloaded) }
      .addOnFailureListener { error ->
        promise.reject("mlkit_model_check_failed", error.message ?: "Model check failed", error)
      }
  }

  @ReactMethod
  fun downloadModel(langCode: String, requireWifi: Boolean, promise: Promise) {
    val resolved = resolveLanguage(langCode)
    if (resolved == null) {
      promise.reject("mlkit_unsupported_language", "Unsupported language: $langCode")
      return
    }
    val model = TranslateRemoteModel.Builder(resolved).build()
    RemoteModelManager.getInstance().download(model, buildConditions(requireWifi))
      .addOnSuccessListener { promise.resolve(true) }
      .addOnFailureListener { error ->
        promise.reject("mlkit_model_download_failed", error.message ?: "Language model download failed", error)
      }
  }

  @ReactMethod
  fun translate(
    text: String,
    sourceLang: String,
    targetLang: String,
    requireWifi: Boolean,
    promise: Promise
  ) {
    val src = resolveLanguage(sourceLang)
    val tgt = resolveLanguage(targetLang)
    if (src == null || tgt == null) {
      promise.reject("mlkit_unsupported_language", "Unsupported language pair: $sourceLang -> $targetLang")
      return
    }
    if (src == tgt) {
      val map = Arguments.createMap()
      map.putString("text", text)
      map.putString("sourceLang", src)
      map.putString("targetLang", tgt)
      promise.resolve(map)
      return
    }
    val translator = getOrCreateTranslator(src, tgt)
    translator.downloadModelIfNeeded(buildConditions(requireWifi))
      .addOnSuccessListener {
        translator.translate(text)
          .addOnSuccessListener { translated ->
            val map = Arguments.createMap()
            map.putString("text", translated)
            map.putString("sourceLang", src)
            map.putString("targetLang", tgt)
            promise.resolve(map)
          }
          .addOnFailureListener { error ->
            promise.reject("mlkit_translate_failed", error.message ?: "On-device translation failed", error)
          }
      }
      .addOnFailureListener { error ->
        promise.reject("mlkit_model_download_failed", error.message ?: "Language model download failed", error)
      }
  }

  @ReactMethod
  fun supportedLanguages(promise: Promise) {
    val list = Arguments.createArray()
    for (lang in TranslateLanguage.getAllLanguages()) {
      list.pushString(lang)
    }
    promise.resolve(list)
  }

  override fun invalidate() {
    super.invalidate()
    for (translator in translators.values) {
      try {
        translator.close()
      } catch (_: Throwable) {
      }
    }
    translators.clear()
    try {
      languageIdentifier.close()
    } catch (_: Throwable) {
    }
  }
}
