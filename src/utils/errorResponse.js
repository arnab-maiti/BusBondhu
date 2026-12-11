export function sendServiceError(res, error, fallbackMessage) {
  if (error?.statusCode) {
    return res.status(error.statusCode).json({
      success: false,
      message: error.message,
    });
  }

  console.error(fallbackMessage, error?.code ?? "unknown");

  return res.status(500).json({
    success: false,
    message: fallbackMessage,
  });
}
