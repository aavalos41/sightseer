-- beamngCompanion: sends the player's real-world position to the companion app over UDP.
--
-- Reads BeamNG.Earth's public modding API (beamngEarth_api, "Modding API v1": api.pose() gives lat / lon / heading /
-- speed) once per SEND_EVERY_S and fires one small JSON datagram at the companion server. Fire-and-forget: nothing is
-- received, nothing blocks the frame, and if the companion isn't running the packets simply go nowhere.
--
-- Optional settings in <BeamNG user folder>/current/settings/beamngCompanion.json, e.g. when the companion runs on
-- another PC:  { "host": "192.168.1.50", "port": 4445, "intervalS": 1 }

local M = {}

local SETTINGS_FILE = '/settings/beamngCompanion.json'
local host, port = '127.0.0.1', 4445
local sendEvery = 1.0

local udp = nil
local timer = 0
local warned = false

local function loadSettings()
  local read = rawget(_G, 'jsonReadFile')
  local ok, data = pcall(function() return read and read(SETTINGS_FILE) end)
  if ok and type(data) == 'table' then
    if type(data.host) == 'string' and data.host ~= '' then host = data.host end
    if tonumber(data.port) then port = tonumber(data.port) end
    if tonumber(data.intervalS) and tonumber(data.intervalS) >= 0.2 then sendEvery = tonumber(data.intervalS) end
  end
end

local function openSocket()
  local ok, socket = pcall(require, 'socket')
  if not ok or type(socket) ~= 'table' then
    if not warned then log('W', 'beamngCompanion', 'luasocket not available: no live position'); warned = true end
    return nil
  end
  local s = socket.udp()
  if not s then return nil end
  s:settimeout(0)
  return s
end

local function num(v, fmt)
  v = tonumber(v)
  if not v or v ~= v or v == math.huge or v == -math.huge then return 'null' end
  return string.format(fmt, v)
end

-- The game's own clock: the level's TimeOfDay (BeamNG.Earth keeps it on the real local time at the player's place,
-- unless the player set the time by hand or a BeamMP server sets it). time is a 0..1 day fraction with noon = 0.
local todName = nil
local function getTod()
  local tod = todName and scenetree.findObject(todName)
  if tod then return tod end
  local names = scenetree.findClassObjects and scenetree.findClassObjects('TimeOfDay')
  todName = names and names[1]
  return todName and scenetree.findObject(todName) or nil
end

local function clockJson()
  local ok, s = pcall(function()
    local tod = getTod()
    if not tod or not tonumber(tod.time) then return '' end
    local hours = ((tonumber(tod.time) + 0.5) % 1) * 24
    local dayLength = tonumber(tod.dayLength)
    local rate = (tod.play and dayLength and dayLength > 0) and (86400 / dayLength) or 0 -- game hours per real hour
    return string.format(',"clockH":%s,"clockRate":%s,"utcOffset":%s',
      num(hours, '%.4f'), num(rate, '%.3f'), num(tod.utcOffset, '%.2f'))
  end)
  return ok and s or ''
end

-- BeamNG.Earth's live weather (API 1.3+, has('weather')): nil before the first report or with weather off.
local function weatherJson(api)
  local ok, s = pcall(function()
    if type(api.has) ~= 'function' or not api.has('weather') then return '' end
    local w = api.weather()
    if type(w) ~= 'table' then return '' end
    return string.format(',"weather":{"code":%s,"tempC":%s,"windMs":%s,"rain":%s,"snow":%s}',
      num(w.code, '%.0f'), num(w.tempC, '%.1f'), num(w.windMs, '%.1f'), num(w.rain, '%.2f'), num(w.snow, '%.2f'))
  end)
  return ok and s or ''
end

function M.onExtensionLoaded()
  loadSettings()
  log('I', 'beamngCompanion', string.format('sending BeamNG.Earth position to %s:%d every %.1fs', host, port, sendEvery))
end

function M.onUpdate(dtReal)
  timer = timer + (dtReal or 0)
  if timer < sendEvery then return end
  timer = 0

  local api = rawget(_G, 'beamngEarth_api')
  if type(api) ~= 'table' or type(api.pose) ~= 'function' then return end -- BeamNG.Earth not loaded
  local okV, major = pcall(api.version)
  if not okV or major ~= 1 then return end                                -- an API we don't know
  local okR, ready = pcall(api.ready)
  if not okR or not ready then return end                                  -- teleporting / loading
  local okP, p = pcall(api.pose)
  if not okP or type(p) ~= 'table' or not tonumber(p.lat) or not tonumber(p.lon) then return end

  udp = udp or openSocket()
  if not udp then return end
  local msg = string.format('{"type":"pose","lat":%s,"lon":%s,"heading":%s,"speed":%s,"alt":%s,"camera":%s%s%s}',
    num(p.lat, '%.7f'), num(p.lon, '%.7f'), num(p.heading, '%.1f'), num(p.speed, '%.2f'), num(p.alt, '%.1f'),
    p.camera and 'true' or 'false', clockJson(), weatherJson(api))
  pcall(udp.sendto, udp, msg, host, port)
end

return M
