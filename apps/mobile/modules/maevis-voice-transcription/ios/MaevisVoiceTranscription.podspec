Pod::Spec.new do |s|
  s.name = 'MaevisVoiceTranscription'
  s.version = '1.0.0'
  s.summary = 'Local recording conversion for maevis dictation.'
  s.author = 'maevis'
  s.homepage = 'https://maevis.ai'
  s.platform = :ios, '18.0'
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
  s.frameworks = 'AudioToolbox'
end
