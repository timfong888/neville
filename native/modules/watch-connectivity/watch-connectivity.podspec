require 'json'

package = JSON.parse(File.read(File.join(__dir__, 'package.json')))

Pod::Spec.new do |s|
  s.name           = 'watch-connectivity'
  s.version        = package['version']
  s.summary        = 'Phone-side WCSession file transfer bridge for Neville.'
  s.homepage       = 'https://github.com/timfong888/neville'
  s.license        = 'MIT'
  s.authors        = 'Neville'
  s.platform       = :ios, '16.0'
  s.source         = { :path => '.' }
  s.source_files   = '*.swift'
  s.swift_version  = '5.9'

  s.dependency 'ExpoModulesCore'

  s.frameworks = 'WatchConnectivity'
end
