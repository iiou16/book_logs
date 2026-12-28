// 値の形の確かめ

/**
 * 値が、キーと値を持つふつうのオブジェクトかどうかを返す。
 * @param {*} value
 * @returns {boolean} null と配列は false
 */
function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export { isPlainObject };
