# CI chỉ gọi bốn lệnh này. Bên trong dùng ngôn ngữ gì là tùy trang.
.PHONY: setup check build clean
setup:   ## cài thư viện
	npm ci
check:   ## lint và test
	node --test "core/**/*.test.mjs"
build: clean  ## xuất trang tĩnh vào dist/
	node core/build.mjs
clean:
	rm -rf dist
