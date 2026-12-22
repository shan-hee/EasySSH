package geoip

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jellydator/ttlcache/v3"
	"github.com/oschwald/maxminddb-golang"
)

type MMDBInfo struct {
	DatabaseType string
	BuildTime    time.Time
}

type mmdbCityRecord struct {
	Country struct {
		ISOCode string            `maxminddb:"iso_code"`
		Names   map[string]string `maxminddb:"names"`
	} `maxminddb:"country"`
	Subdivisions []struct {
		Names map[string]string `maxminddb:"names"`
	} `maxminddb:"subdivisions"`
	City struct {
		Names map[string]string `maxminddb:"names"`
	} `maxminddb:"city"`
	Location struct {
		Latitude  float64 `maxminddb:"latitude"`
		Longitude float64 `maxminddb:"longitude"`
	} `maxminddb:"location"`
}

type Location struct {
	Country     string  `json:"country"`
	CountryCode string  `json:"country_code"`
	Region      string  `json:"region"`
	City        string  `json:"city"`
	Latitude    float64 `json:"latitude,omitempty"`
	Longitude   float64 `json:"longitude,omitempty"`
}

func (l *Location) String() string {
	if l == nil {
		return ""
	}
	if l.City != "" && l.Region != "" {
		return fmt.Sprintf("%s, %s", l.City, l.Region)
	}
	if l.City != "" {
		return l.City
	}
	if l.Region != "" {
		return l.Region
	}
	return l.Country
}

type Client struct {
	httpClient *http.Client
	cache      *ttlcache.Cache[string, Location]
	dbMu       sync.RWMutex
	localDB    *maxminddb.Reader
	mu         sync.Mutex
	retryAfter time.Time
	public     *Location
	publicAt   time.Time
}

// ValidateMMDB verifies that path contains a readable MaxMind/DB-IP MMDB file
// without keeping any OS file handle open.
func ValidateMMDB(path string) (MMDBInfo, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return MMDBInfo{}, fmt.Errorf("read mmdb file: %w", err)
	}
	reader, err := maxminddb.FromBytes(data)
	if err != nil {
		return MMDBInfo{}, fmt.Errorf("invalid mmdb database: %w", err)
	}
	defer reader.Close()
	return MMDBInfo{
		DatabaseType: reader.Metadata.DatabaseType,
		BuildTime:    time.Unix(int64(reader.Metadata.BuildEpoch), 0).UTC(),
	}, nil
}

// LoadMMDB loads (or hot-reloads) a local MMDB database into memory. Using
// FromBytes avoids keeping mmap file locks on Windows during atomic updates.
func (c *Client) LoadMMDB(path string) (MMDBInfo, error) {
	if c == nil {
		return MMDBInfo{}, fmt.Errorf("geoip client is nil")
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return MMDBInfo{}, fmt.Errorf("read mmdb file: %w", err)
	}
	reader, err := maxminddb.FromBytes(data)
	if err != nil {
		return MMDBInfo{}, fmt.Errorf("invalid mmdb database: %w", err)
	}
	info := MMDBInfo{
		DatabaseType: reader.Metadata.DatabaseType,
		BuildTime:    time.Unix(int64(reader.Metadata.BuildEpoch), 0).UTC(),
	}
	c.dbMu.Lock()
	old := c.localDB
	c.localDB = reader
	c.dbMu.Unlock()
	if old != nil {
		_ = old.Close()
	}
	c.cache.DeleteAll()
	c.mu.Lock()
	c.public = nil
	c.publicAt = time.Time{}
	c.mu.Unlock()
	return info, nil
}

func (c *Client) HasLocalDB() bool {
	if c == nil {
		return false
	}
	c.dbMu.RLock()
	defer c.dbMu.RUnlock()
	return c.localDB != nil
}

func (c *Client) Close() error {
	if c == nil {
		return nil
	}
	c.dbMu.Lock()
	old := c.localDB
	c.localDB = nil
	c.dbMu.Unlock()
	if old != nil {
		return old.Close()
	}
	return nil
}

func (c *Client) lookupLocal(ip net.IP) (*Location, bool) {
	c.dbMu.RLock()
	reader := c.localDB
	c.dbMu.RUnlock()
	if reader == nil {
		return nil, false
	}
	var rec mmdbCityRecord
	if err := reader.Lookup(ip, &rec); err != nil {
		return nil, false
	}
	code := strings.ToUpper(strings.TrimSpace(rec.Country.ISOCode))
	country := strings.TrimSpace(rec.Country.Names["en"])
	if len(code) != 2 || country == "" {
		return nil, false
	}
	region := ""
	if len(rec.Subdivisions) > 0 {
		region = strings.TrimSpace(rec.Subdivisions[0].Names["en"])
	}
	city := strings.TrimSpace(rec.City.Names["en"])
	return &Location{
		Country:     country,
		CountryCode: code,
		Region:      region,
		City:        city,
		Latitude:    rec.Location.Latitude,
		Longitude:   rec.Location.Longitude,
	}, true
}

func NewClient() *Client {
	return &Client{
		httpClient: &http.Client{},
		cache: ttlcache.New(
			ttlcache.WithTTL[string, Location](24*time.Hour),
			ttlcache.WithCapacity[string, Location](1024),
			ttlcache.WithDisableTouchOnHit[string, Location](),
		),
	}
}

// PublicLocation resolves the approximate location of the EasySSH process's
// public egress address. The request is server-side so the browser's own IP is
// never mistaken for the deployment location. The result is cached in memory
// for one day because this is only an approximate map origin.
func (c *Client) PublicLocation(ctx context.Context) (*Location, error) {
	if c == nil {
		return nil, fmt.Errorf("geoip client is nil")
	}
	c.mu.Lock()
	if c.public != nil && time.Since(c.publicAt) < 24*time.Hour {
		location := *c.public
		c.mu.Unlock()
		return &location, nil
	}
	c.mu.Unlock()

	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://api.ipify.org?format=json", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("public IP lookup failed: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("public IP lookup returned HTTP %d", resp.StatusCode)
	}
	var result struct {
		IP string `json:"ip"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 8*1024)).Decode(&result); err != nil {
		return nil, fmt.Errorf("invalid public IP response: %w", err)
	}
	if net.ParseIP(strings.TrimSpace(result.IP)) == nil {
		return nil, fmt.Errorf("public IP response contains an invalid address")
	}
	location, err := c.Lookup(ctx, result.IP)
	if err != nil {
		return nil, err
	}
	c.mu.Lock()
	c.public = location
	c.publicAt = time.Now()
	c.mu.Unlock()
	return location, nil
}

func (c *Client) Lookup(ctx context.Context, ipOrHost string) (*Location, error) {
	// DNS 解析与 HTTP 请求共用超时，避免位置识别长时间阻塞服务器保存或登录。
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()

	ip, err := resolveIP(ctx, ipOrHost)
	if err != nil {
		return nil, err
	}
	if isLocalAddress(ip) {
		return &Location{Country: "Private Network", CountryCode: "LAN"}, nil
	}
	if c == nil {
		return nil, fmt.Errorf("geoip client is nil")
	}

	key := ip.String()
	if item := c.cache.Get(key); item != nil {
		location := item.Value()
		return &location, nil
	}
	if local, ok := c.lookupLocal(ip); ok {
		c.cache.Set(key, *local, ttlcache.DefaultTTL)
		return local, nil
	}
	c.mu.Lock()
	retryAfter := c.retryAfter
	c.mu.Unlock()
	if time.Now().Before(retryAfter) {
		return nil, fmt.Errorf("ipwho.is rate limit exceeded; retry after %s", retryAfter.Format(time.RFC3339))
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet,
		"https://ipwho.is/"+key+"?fields=success,message,country,country_code,region,city,latitude,longitude", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("ipwho.is lookup failed: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusTooManyRequests {
		retryAfter := rateLimitReset(resp.Header.Get("Retry-After"))
		c.mu.Lock()
		if retryAfter.After(c.retryAfter) {
			c.retryAfter = retryAfter
		}
		c.mu.Unlock()
		return nil, fmt.Errorf("ipwho.is rate limit exceeded; retry after %s", retryAfter.Format(time.RFC3339))
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("ipwho.is returned HTTP %d", resp.StatusCode)
	}
	var result struct {
		Success bool   `json:"success"`
		Message string `json:"message"`
		Location
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 64*1024)).Decode(&result); err != nil {
		return nil, fmt.Errorf("invalid ipwho.is response: %w", err)
	}
	if !result.Success {
		return nil, fmt.Errorf("ipwho.is lookup failed: %s", result.Message)
	}
	if len(result.CountryCode) != 2 || result.Country == "" {
		return nil, fmt.Errorf("ipwho.is returned incomplete country information")
	}
	c.cache.Set(key, result.Location, ttlcache.DefaultTTL)
	return &result.Location, nil
}

func rateLimitReset(value string) time.Time {
	now := time.Now()
	if seconds, err := strconv.ParseInt(value, 10, 32); err == nil && seconds >= 0 {
		return now.Add(time.Duration(seconds) * time.Second)
	}
	if reset, err := http.ParseTime(value); err == nil && reset.After(now) {
		return reset
	}
	// 免费接口按天限额；缺少 Retry-After 时暂停一天，不继续消耗请求。
	return now.Add(24 * time.Hour)
}

func resolveIP(ctx context.Context, ipOrHost string) (net.IP, error) {
	ipOrHost = strings.TrimSpace(ipOrHost)
	if ipOrHost == "" {
		return nil, fmt.Errorf("ip or host is required")
	}
	if ip := net.ParseIP(ipOrHost); ip != nil {
		return ip, nil
	}
	addresses, err := net.DefaultResolver.LookupIP(ctx, "ip", ipOrHost)
	if err != nil || len(addresses) == 0 {
		if err != nil {
			return nil, fmt.Errorf("failed to resolve host %q: %w", ipOrHost, err)
		}
		return nil, fmt.Errorf("failed to resolve host %q", ipOrHost)
	}
	for _, address := range addresses {
		if address.To4() != nil {
			return address, nil
		}
	}
	return addresses[0], nil
}

func isLocalAddress(ip net.IP) bool {
	return ip.IsPrivate() || ip.IsLoopback() || ip.IsLinkLocalUnicast() || ip.IsUnspecified()
}
